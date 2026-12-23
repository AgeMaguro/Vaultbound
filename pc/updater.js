// Updates for the PC app. The GitHub release holds Vaultbound-PC.exe and version-pc.txt ("<build number> <sha256>").
// The new exe is downloaded next to the running one; a small script swaps them after the app closes and starts it again.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BASE = 'https://github.com/AgeMaguro/Vaultbound/releases/download/vaultbound-latest/';

function parseVersion(text) {
  const m = /^(\d+)\s+([0-9a-f]{64})\s*$/i.exec(String(text).trim());
  if (!m) throw new Error('unreadable version file');
  return { build: Number(m[1]), sha: m[2].toLowerCase() };
}
function swapScript(exe) {
  return ['@echo off', 'setlocal', 'set n=0', ':wait', 'ping -n 2 127.0.0.1 >nul', 'set /a n+=1',
    `move /y "${exe}" "${exe}.old" >nul 2>&1`,
    `if exist "${exe}" if %n% lss 40 goto wait`,
    `if exist "${exe}" goto start`,                        // still locked: keep the old version
    `move /y "${exe}.download" "${exe}" >nul 2>&1`,
    `if not exist "${exe}" move /y "${exe}.old" "${exe}" >nul 2>&1`,
    ':start', `start "" "${exe}"`, `del "${exe}.old" >nul 2>&1`, 'del "%~f0"'].join('\r\n');
}
class Updater {
  constructor({ fetch, version, exe, quit }) { Object.assign(this, { fetch, exe, quit }); this.mine = Number(String(version).split('.')[2]) || 0; this.busy = false; }
  async latest() {
    const r = await this.fetch(BASE + 'version-pc.txt', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return parseVersion(await r.text());
  }
  async check() {
    let v; try { v = await this.latest(); } catch (e) { throw new Error('Couldn\'t check for updates. Try again later.'); }
    return { newer: v.build > this.mine, latest: '1.0.' + v.build };
  }
  async install() {
    if (!this.exe) throw new Error('Updates only work in Vaultbound-PC.exe.');
    if (this.busy) throw new Error('The update is already downloading.');
    this.busy = true;
    const tmp = this.exe + '.download';
    try {
      const v = await this.latest(), r = await this.fetch(BASE + 'Vaultbound-PC.exe', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = Buffer.from(await r.arrayBuffer());
      if (crypto.createHash('sha256').update(data).digest('hex') !== v.sha) throw new Error('the download was damaged');
      fs.writeFileSync(tmp, data);
      const bat = path.join(os.tmpdir(), 'vaultbound-update-' + process.pid + '.cmd');
      fs.writeFileSync(bat, swapScript(this.exe));
      await new Promise((ok, no) => {
        const c = spawn('cmd.exe', ['/c', bat], { detached: true, stdio: 'ignore', windowsHide: true });
        c.on('error', no); c.on('spawn', () => { c.unref(); ok(); });
      });
      this.quit();
    } catch (e) {
      this.busy = false; fs.rmSync(tmp, { force: true });
      throw new Error('The update didn\'t work: ' + e.message + '. Try again later.');
    }
  }
}
module.exports = { Updater, parseVersion, swapScript };
