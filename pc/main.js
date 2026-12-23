// Vaultbound for Windows: a small Electron shell around the same page the Android app shows (app/src/main/assets).
// Settings, the encrypted API key and preferences live in %APPDATA%\Vaultbound.
const { app, BrowserWindow, Menu, dialog, ipcMain, net, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { VaultFiles, tooBroad } = require('./vault');
const { ClaudeClient } = require('./claude');
const { Updater } = require('./updater');

if (process.env.VAULTBOUND_DATA) app.setPath('userData', process.env.VAULTBOUND_DATA);   // used by the tests
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

const PAGE = path.join(__dirname, 'page', 'index.html');
const conf = () => path.join(app.getPath('userData'), 'vaultbound.json');
let win = null, settings = {}, vault = null, queue = Promise.resolve();
const claude = new ClaudeClient((u, o) => net.fetch(u, o));
let updater;

function save() { fs.mkdirSync(path.dirname(conf()), { recursive: true }); fs.writeFileSync(conf(), JSON.stringify(settings, null, 1)); }
function info() { return { platform: 'pc', vault: vault ? vault.name() : null, hasKey: !!settings.key, version: app.getVersion() }; }
function needVault() { if (!vault) throw new Error('Choose your vault folder first.'); return vault; }
function loadKey() {
  if (!settings.key) throw new Error('Add your Claude API key in Settings first.');
  try { return safeStorage.decryptString(Buffer.from(settings.key, 'base64')); } catch (e) { throw new Error('The saved API key can\'t be unlocked. Enter it again in Settings.'); }
}

const files = {                                 // done one at a time, in order
  list: () => needVault().list(),
  async readMany(a) { const out = {}; for (const p of a.paths) { const t = await needVault().read(p); if (t !== null) out[p] = t; } return out; },
  async write(a) { await needVault().write(a.path, a.text); return true; },
  async remove(a) { await needVault().remove(a.path); return true; }
};
const other = {
  info,
  async pickVault() {
    const r = await dialog.showOpenDialog(win, { title: 'Choose your Obsidian vault', buttonLabel: 'Use this vault', properties: ['openDirectory', 'createDirectory'], defaultPath: settings.vault || app.getPath('documents') });
    if (r.canceled || !r.filePaths[0]) return info();
    const dir = r.filePaths[0];
    if (tooBroad(dir, ['home', 'desktop', 'documents', 'downloads'].map(n => app.getPath(n)))) throw new Error('That folder holds more than one vault. Open it and choose the vault folder inside.');
    vault = new VaultFiles(dir); settings.vault = dir; save();
    return info();
  },
  setKey(a) {
    const key = String(a.key).trim();
    if (!/^[\x21-\x7e]{20,300}$/.test(key)) throw new Error('That doesn\'t look like an API key. Copy the whole key and paste it again.');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows can\'t encrypt the key right now, so it wasn\'t saved.');
    settings.key = safeStorage.encryptString(key).toString('base64'); save(); return info();
  },
  clearKey() { delete settings.key; save(); return info(); },
  cancel(a) { claude.cancel(a.id); return true; },
  async openNote(a) {
    const file = await needVault().full(a.path + '.md');
    try { await shell.openExternal('obsidian://open?path=' + encodeURIComponent(file)); } catch (e) { throw new Error('Obsidian isn\'t installed on this PC.'); }
    return true;
  },
  async openConsole() { await shell.openExternal('https://platform.claude.com/settings/keys'); return true; },
  bars(a) { if (/^#[0-9a-f]{6}$/i.test(a.color)) win.setBackgroundColor(a.color); return true; },
  updateCheck: () => updater.check(),
  async updateInstall() { await updater.install(); return true; }
};

ipcMain.on('call', async (e, id, method, json) => {
  if (!win || e.sender !== win.webContents) return;
  const reply = (type, value) => { if (win && !win.isDestroyed()) win.webContents.send('reply', id, type, value); };
  try {
    const args = JSON.parse(json);
    if (method === 'ai') return void claude.send(id, loadKey(), args.body, reply);
    let result;
    if (Object.hasOwn(files, method)) { const run = queue.then(() => files[method](args)); queue = run.catch(() => {}); result = await run; }
    else if (Object.hasOwn(other, method)) result = await other[method](args);
    else throw new Error('Unknown request: ' + method);
    reply('ok', result);
  } catch (err) { reply('error', err.message || String(err)); }
});

function open() {
  const b = settings.window || {};
  win = new BrowserWindow({ width: b.width || 1000, height: b.height || 900, minWidth: 420, minHeight: 560, title: 'Vaultbound', show: false,
    backgroundColor: '#141B2D', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const wc = win.webContents;
  win.once('ready-to-show', () => { if (b.max) win.maximize(); wc.setZoomLevel(settings.zoom || 0); win.show(); });
  win.on('close', () => { settings.window = Object.assign({ max: win.isMaximized() }, (({ width, height }) => ({ width, height }))(win.getNormalBounds())); settings.zoom = wc.getZoomLevel(); try { save(); } catch (e) { /* only the window size is lost */ } });
  win.on('closed', () => { win = null; claude.cancelAll(); });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  wc.session.setPermissionRequestHandler((w, p, cb) => cb(false));
  wc.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return;
    const zoom = k.control && { '=': 1, '+': 1, '-': -1, '0': 0 }[k.key];
    if (k.key === 'F11') win.setFullScreen(!win.isFullScreen());
    else if (typeof zoom === 'number') wc.setZoomLevel(zoom ? Math.max(-3, Math.min(5, wc.getZoomLevel() + zoom * 0.5)) : 0);
    else return;
    e.preventDefault();
  });
  wc.on('context-menu', (e, p) => {
    if (p.isEditable) Menu.buildFromTemplate([{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]).popup();
    else if (p.selectionText) Menu.buildFromTemplate([{ role: 'copy' }]).popup();
  });
  win.loadFile(PAGE);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  try { settings = JSON.parse(fs.readFileSync(conf(), 'utf8')); } catch (e) { settings = {}; }
  if (settings.vault) vault = new VaultFiles(settings.vault);
  updater = new Updater({ fetch: (u, o) => net.fetch(u, o), version: app.getVersion(), exe: process.env.PORTABLE_EXECUTABLE_FILE, quit: () => setTimeout(() => app.quit(), 500) });
  open();
});
app.on('window-all-closed', () => app.quit());
