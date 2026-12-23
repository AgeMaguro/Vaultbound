// The vault folder on this PC. Paths are relative with forward slashes, like "My Story/Places/Old Mill.md".
// Nothing outside the chosen folder can be read or written.
const fs = require('fs/promises');
const path = require('path');

const MAX_FILES = 6000;

class VaultFiles {
  constructor(root) { this.root = path.resolve(root); }
  name() { return path.basename(this.root); }

  async list() {
    try { await fs.access(this.root); } catch (e) { throw new Error('The vault folder can\'t be found. Choose it again in Settings.'); }
    const out = [];
    const walk = async (dir, prefix, depth) => {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (e) { if (!depth) throw e; return; }
      for (const e of entries) {
        if (e.name.startsWith('.') || out.length >= MAX_FILES) continue;   // .obsidian, .trash, .git
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 10) await walk(full, prefix + e.name + '/', depth + 1); }
        else if (e.isFile()) {                                             // links to other places are skipped
          try { const s = await fs.stat(full); out.push({ path: prefix + e.name, mtime: s.mtimeMs, size: s.size }); } catch (gone) { /* deleted meanwhile */ }
        }
      }
    };
    await walk(this.root, '', 0);
    return out;
  }

  async full(rel) {
    const parts = String(rel).split('/');
    if (parts.some(p => !p || p.startsWith('.') || /[\\:*?"<>|\u0000-\u001f]/.test(p))) throw new Error('Bad file name: ' + rel);
    const file = path.join(this.root, ...parts), root = await fs.realpath(this.root);
    for (let at = file; at.length >= this.root.length; at = path.dirname(at)) {   // follow links to where they really go
      let real; try { real = await fs.realpath(at); } catch (e) { continue; }
      if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Outside the vault: ' + rel);
      break;
    }
    return file;
  }
  async read(rel) {
    try { return await fs.readFile(await this.full(rel), 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
  }
  async write(rel, text) {
    const file = await this.full(rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    for (let i = 0; ; i++) {                    // Obsidian, a sync tool or antivirus may hold the file for a moment
      try { return await fs.writeFile(file, text, 'utf8'); } catch (e) {
        if (i >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error('Couldn\'t write ' + rel + ' (' + (e.code || e.message) + ').');
        await new Promise(r => setTimeout(r, 150 * (i + 1)));
      }
    }
  }
  async remove(rel) { await fs.rm(await this.full(rel), { force: true }); }
}

// Folders that hold far more than one vault: refused, so the app never reads through a whole drive or profile.
function tooBroad(dir, special) {
  const d = path.resolve(dir), same = x => x && path.resolve(x).toLowerCase() === d.toLowerCase();
  return path.dirname(d) === d || special.some(same);
}
module.exports = { VaultFiles, tooBroad };
