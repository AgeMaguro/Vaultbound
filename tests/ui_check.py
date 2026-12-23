"""Plays a story in a phone-sized browser with a pretend phone side and pretend Claude replies.
Usage: python3 tests/ui_check.py <folder for screenshots>"""
import json, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
fx = json.loads(subprocess.check_output(['node', '-e', 'process.stdout.write(JSON.stringify(require("%s/tests/fixtures.js")))' % root]))
MOCK = """
window.__fx = %s; window.__files = {}; window.__t = {}; window.__clock = 1; window.__reqs = []; window.__fail = null;
window.__info = {vault: null, hasKey: false, version: 'test'};
window.Native = { call(id, m, a) { a = JSON.parse(a); const F = __files, r = (t, v) => setTimeout(() => __native(id, t, v), 1);
  if (m === 'info') return r('ok', __info);
  if (m === 'pickVault') { __info.vault = 'Stories'; return r('ok', __info); }
  if (m === 'setKey') { __info.hasKey = true; return r('ok', __info); }
  if (m === 'updateCheck') return window.__latest ? r('ok', {newer: __latest !== 'same', latest: '1.0.105'}) : r('error', "Couldn't check for updates. Try again later.");
  if (m === 'updateInstall') { window.__installs = (window.__installs || 0) + 1; return r('error', 'Allow Vaultbound to install updates, come back, and tap Update again.'); }
  if (m === 'list') return r('ok', Object.keys(F).map(p => ({path: p, mtime: __t[p] || 1, size: F[p].length})));
  if (m === 'readMany') { const o = {}; a.paths.forEach(p => { if (p in F) o[p] = F[p]; }); return r('ok', o); }
  if (m === 'write') { F[a.path] = a.text; __t[a.path] = ++__clock; return r('ok', true); }
  if (m === 'remove') { delete F[a.path]; return r('ok', true); }
  if (m === 'ai') { const b = JSON.parse(a.body); __reqs.push(b); if (__fail) { const f = __fail; __fail = null; return r('aierror', f); }
    const p = b.output_config.format.schema.properties; const o = p.question ? __fx.question : p.title ? __fx.forge : (window.__next || __fx.turn); window.__next = null;
    const s = JSON.stringify(o); let i = 0; const step = () => { if (i < s.length) { __native(id, 'delta', s.slice(i, i += 90)); setTimeout(step, 4); } else r('done', {stop: 'end_turn', usage: {input_tokens: 900, output_tokens: 700, cache_read_input_tokens: 3000}}); }; return step(); }
  r('ok', true); } };
""" % json.dumps(fx)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 412, 'height': 892}, device_scale_factor=1.5)
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.add_init_script(MOCK); pg.goto('file://%s/app/src/main/assets/index.html' % root)
    shot = lambda n: (pg.wait_for_timeout(1400), pg.screenshot(path=str(out / (n + '.png'))))
    wide = lambda n: errs.append('sideways scroll: ' + n) if pg.evaluate('document.documentElement.scrollWidth > innerWidth') else None
    pg.wait_for_selector('.steps'); shot('1-setup')
    pg.click('text=Choose folder'); pg.fill('input[type=password]', 'x' * 30); pg.click('text=Save key')
    pg.click('text=Start a new story')
    pg.wait_for_selector('.choice'); assert 'null' not in pg.inner_text('#app'), 'null on the first question'; shot('0-first'); pg.click('.choice >> nth=0')
    for i in range(4):
        pg.wait_for_selector('text=Question %d of 5' % (i + 2)); pg.wait_for_selector('.choice')
        if i == 1: shot('2-question'); wide('question')
        if i == 2: pg.fill('textarea', 'A bell-ringer who was <b>dismissed</b>'); pg.click('text=Continue')
        else: pg.click('.choice >> nth=1')
    pg.wait_for_selector('text=Before it begins'); shot('3-before'); pg.click('.toggle >> nth=2 >> text=On'); pg.click('text=Create the world')
    pg.wait_for_selector('.tale .choice'); shot('4-opening'); wide('story')
    pg.evaluate('window.__fail = {status: 529, message: ""}')
    pg.click('.choice >> nth=0'); pg.wait_for_selector('.moment'); pg.wait_for_timeout(300); pg.screenshot(path=str(out / '5-rolling.png'))
    pg.wait_for_selector('.trouble'); roll = pg.inner_text('.rolled .soft'); shot('6-busy'); pg.click('.trouble .btn')
    pg.wait_for_selector('.tale > .turn:nth-of-type(2) .kept'); assert roll in pg.inner_text('.tale'), 'the roll changed on retry'
    pg.wait_for_selector('.compose'); shot('7-turn'); wide('turn')
    pg.evaluate('window.__next = Object.assign({}, __fx.turn, {notes: [], time_of_day: "dawn", roll: {needed: true, stat: "dex", dc: 12, talent: "Climbing", reason: "The rope is wet and fraying"}})')
    pg.fill('.compose textarea', 'I swing across on the bell rope'); pg.click('text=Do it'); pg.wait_for_selector('text=Dexterity check'); shot('8-dawn-roll')
    pg.evaluate('window.__next = Object.assign({}, __fx.turn, {time_of_day: "day", hero: Object.assign({}, __fx.turn.hero, {hp_change: 0, level_up: true})})')
    pg.click('.moment .btn'); pg.wait_for_selector('.stats'); shot('9-day-level'); pg.click('.stats button >> nth=1'); pg.wait_for_selector('.compose')
    pg.click('.life'); shot('10-hero'); pg.click('[aria-label=Close]')
    pg.click('[aria-label="Story menu"]'); shot('11-menu'); pg.click('#sheet >> text=Journal'); shot('12-journal'); pg.click('.note-row >> nth=1'); shot('13-note'); wide('note')
    pg.evaluate('__back()'); pg.evaluate('__back()'); pg.click('#sheet >> text=Settings'); shot('14-settings'); assert pg.locator('text=A new version').count() == 0
    pg.click('button:text-is("Check for updates")'); pg.wait_for_selector("text=Couldn't check"); pg.evaluate('window.__latest = "same"'); pg.click('button:text-is("Check for updates")'); pg.wait_for_selector('text=You have the newest version')
    pg.evaluate('window.__latest = "new"'); pg.click('button:text-is("Check for updates")'); pg.click('text=Update to 1.0.105'); pg.wait_for_selector('#toast >> text=Allow Vaultbound'); assert pg.is_enabled('text=Update to 1.0.105'); shot('18-update'); pg.evaluate('__back()')
    pg.evaluate('__back()'); pg.wait_for_selector('.story-row'); pg.wait_for_selector('text=A new version of Vaultbound is ready'); shot('15-library'); pg.click('.story-row'); pg.wait_for_selector('.compose')
    n = pg.locator('.tale > article').count(); pg.fill('.compose textarea', 'Wait'); pg.click('text=Do it'); pg.wait_for_selector('.tale > article >> nth=%d' % (n + 0)); pg.wait_for_selector('.compose')
    pg.click('[aria-label="Story menu"]'); pg.click('text=Take back the last turn'); pg.wait_for_selector('#toast:not([hidden])'); assert pg.locator('.tale > article').count() == n, 'undo'
    # Dice off, with a roll waiting: the story must still go on, without odds or rolls
    pg.evaluate('window.__next = Object.assign({}, __fx.turn, {roll: {needed: true, stat: "dex", dc: 12, talent: "", reason: "Slick stone"}})')
    pg.fill('.compose textarea', 'Jump'); pg.click('text=Do it'); pg.wait_for_selector('.moment .btn')
    pg.click('[aria-label="Story menu"]'); pg.click('#sheet .toggle >> text=Off'); pg.wait_for_selector('text=Claude decides how'); shot('16-dice-off'); pg.click('[aria-label=Close]')
    n = pg.locator('.tale > article').count(); pg.click('text=Go through with it'); pg.wait_for_selector('.tale > article >> nth=%d' % n); pg.wait_for_selector('.compose')
    assert pg.locator('.odds').count() == 0 and pg.locator('.tale > article >> nth=-1 >> .rolled').count() == 0, 'dice still showing'; shot('17-no-dice')
    assert 'null' not in pg.inner_text('#app') and 'undefined' not in pg.inner_text('#app')
    (out / 'files.json').write_text(json.dumps(pg.evaluate('__files'), indent=1)); (out / 'request.json').write_text(json.dumps(pg.evaluate('__reqs.at(-1)'), indent=1, ensure_ascii=False))
    b.close()
print('PROBLEMS:' if errs else 'UI OK', errs)
