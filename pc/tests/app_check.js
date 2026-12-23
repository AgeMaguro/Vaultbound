// Plays a story in the real desktop app. Usage: npm run page && node tests/app_check.js <screenshot folder>   (needs playwright-core)
const { _electron } = require('playwright-core'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
(async () => {
  const out = process.argv[2], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbapp-')), v = path.join(dir, 'Stories'); fs.mkdirSync(v + '/.obsidian', { recursive: true }); fs.mkdirSync(out, { recursive: true });
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--password-store=basic', path.join(__dirname, 'app-main.js')], env: { ...process.env, VAULTBOUND_DATA: dir + '/data', VB_PICK: v } });
  let a = await launch(), p = await a.firstWindow(); const errs = []; const watch = p => { p.setDefaultTimeout(15000); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); }; watch(p);
  const shot = async n => { await p.waitForTimeout(1300); await p.screenshot({ path: out + '/' + n + '.png' }); };
  await p.waitForSelector('text=on this PC'); await shot('pc-1-setup');
  await p.click('text=Choose folder'); await p.waitForSelector('text=Vault: Stories'); await p.fill('input[type=password]', 'sk-test-' + 'x'.repeat(30)); await p.click('text=Save key');
  await p.click('text=Start a new story'); for (let i = 1; i <= 5; i++) { await p.waitForSelector(`text=Question ${i} of 5`); await p.click('.choice >> nth=0'); }
  await p.click('text=Create the world'); await p.waitForSelector('.compose'); await shot('pc-2-story');
  assert.ok(fs.existsSync(v + '/The Ninth Bell/Characters/Bram Oake.md'));
  fs.appendFileSync(v + '/The Ninth Bell/Characters/Bram Oake.md', '\nHe hums when he lies.\n');               // an edit in Obsidian
  await p.fill('.compose textarea', 'I ask Bram about the bell'); await p.press('.compose textarea', 'Shift+Enter'); assert.match(await p.inputValue('.compose textarea'), /\n/); await p.press('.compose textarea', 'Enter');
  await p.waitForSelector('.tale > article >> nth=1'); await p.waitForSelector('.compose'); await shot('pc-3-turn');
  const sent = await a.evaluate(() => global.sent); assert.match(sent.at(-1).last, /hums when he lies/); assert.match(sent.at(-1).key, /^sk-test/);
  await p.click('[aria-label="Story menu"]'); await p.click('#sheet >> text=Settings'); await shot('pc-4-settings'); await p.keyboard.press('Escape'); await p.waitForSelector('#sheet', { state: 'hidden' });
  await a.close();
  assert.doesNotMatch(fs.readFileSync(dir + '/data/vaultbound.json', 'utf8'), /sk-test/, 'the key is stored in the clear');
  a = await launch(); p = await a.firstWindow(); watch(p); await p.click('.story-row'); await p.waitForSelector('.compose'); assert.equal(await p.locator('.tale > article').count(), 2, 'story continues after a restart');
  await a.close(); console.log(errs.length ? 'PROBLEMS ' + errs : 'APP OK');
})().catch(e => { console.error(e); process.exit(1); });
