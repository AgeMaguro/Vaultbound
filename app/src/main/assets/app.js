/* Vaultbound screens. All text goes in as text, never as HTML. */
'use strict';
const E = window.Engine, app = document.getElementById('app'), sheet = document.getElementById('sheet');
const $ = (s, el) => (el || document).querySelector(s);

/* ---------- the phone or PC side ---------- */
const calls = new Map(); let callNo = 0;
window.__native = (id, type, value) => {
  const c = calls.get(id); if (!c) return;
  if (type === 'delta') { c.delta && c.delta(value); return; }
  calls.delete(id);
  if (type === 'ok' || type === 'done') c.ok(value);
  else if (type === 'aierror') c.no(Object.assign(new Error(value.message || ''), { status: value.status }));
  else c.no(new Error(String(value)));
};
function native(method, args, delta) {
  if (!window.Native) return Promise.reject(new Error('Open this in the Vaultbound app.'));
  const id = 'c' + (++callNo);
  const p = new Promise((ok, no) => calls.set(id, { ok, no, delta }));
  p.id = id;
  window.Native.call(id, method, JSON.stringify(args || {}));
  return p;
}
if (window.Native && window.Native.onReply) window.Native.onReply((id, type, value) => window.__native(id, type, value));   // PC app
window.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) { e.preventDefault(); window.__back(); } });
const vault = new E.Vault({
  list: () => native('list'), readMany: paths => native('readMany', { paths }),
  write: (path, text) => native('write', { path, text }), remove: path => native('remove', { path })
});

/* ---------- small helpers ---------- */
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
function svg(box, d) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('viewBox', box); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s;
}
const ICONS = { back: 'M15 5l-7 7 7 7', menu: 'M5 7h14M5 12h14M5 17h14', gear: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4', close: 'M6 6l12 12M18 6L6 18' };
const icon = (name, label, onclick) => h('button.icon', { onclick, 'aria-label': label }, svg('0 0 24 24', ICONS[name]));
const btn = (text, onclick, quiet) => h('button.btn' + (quiet ? '.quiet' : ''), { onclick }, text);
let toastTimer;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}
const prefs = {
  get(k, d) { try { const v = localStorage.getItem('vb_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('vb_' + k, JSON.stringify(v)); } catch (e) { /* not saved this time */ } }
};
const model = () => { const m = prefs.get('model', 'claude-sonnet-5-6'); return E.MODELS[m] ? m : 'claude-sonnet-5-6'; };
const BARS = { night: '#141B2D', dawn: '#F0DFE2', day: '#DFE9E2', dusk: '#2D2039', underground: '#171B1A' };
function light(time) {
  const t = prefs.get('dark', false) && time !== 'underground' && time !== 'dusk' ? 'night' : (BARS[time] ? time : 'night');
  document.documentElement.dataset.time = t;
  native('bars', { color: BARS[t], light: t === 'dawn' || t === 'day' }).catch(() => {});
}
let info = { vault: null, hasKey: false, version: '', platform: '' };
const onPC = () => info.platform === 'pc', device = () => onPC() ? 'PC' : 'phone';
let state = null, busy = null, onBack = null;
window.__back = () => {
  if (!sheet.hidden) { const b = sheet.back; b ? b() : closeSheet(); return true; }
  if (onBack) { onBack(); return true; }
  return false;
};
function show(...kids) { app.replaceChildren(...kids); window.scrollTo(0, 0); }

/* ---------- asking Claude ---------- */
function explain(e) {
  switch (e.status) {
    case 401: return 'Claude rejected the API key. Check it in Settings.';
    case 403: return 'This API key isn\'t allowed to do that. ' + e.message;
    case 429: return 'Too many requests, or the spending limit was reached. Wait a minute and try again.';
    case 529: return 'Claude is very busy right now. Try again in a moment.';
    default: return e.message || 'Something went wrong. Try again.';
  }
}
async function ask(req, onText) {
  for (let attempt = 0; ; attempt++) {
    let text = '';
    const call = native('ai', { body: JSON.stringify(req) }, d => { text += d; onText && onText(text); });
    busy = call.id;
    let done;
    try { done = await call; } finally { busy = null; }
    const total = prefs.get('spent', 0) + E.cost(req.model, done.usage); prefs.set('spent', total);
    if (done.stop === 'refusal') throw new Error('The storyteller declined to continue that way. Try a different approach.');
    if (done.stop === 'max_tokens' || done.stop === 'model_context_window_exceeded') throw new Error('The reply was cut off before it finished. Try again.');
    if (done.stop !== 'schema_enforcement_failed') {
      try { return JSON.parse(text); } catch (e) { /* fall through and retry once */ }
    }
    if (attempt) throw new Error('The reply came back garbled. Try again.');
    onText && onText('');
  }
}
function stopAsking() { if (busy) native('cancel', { id: busy }).catch(() => {}); }

/* ---------- updates ---------- */
let update = null;                                           // the newest version, once we know there is one
let checked = null;                                          // the check made when the app opens
function checkUpdate() {
  return native('updateCheck').then(u => { update = u.newer ? u.latest : null; return u; });
}
function installButton(quiet) {
  const b = btn('Update to ' + update, async () => {
    if (working) return toast('Wait for this passage to finish.');
    b.disabled = true; b.textContent = 'Downloading\u2026';
    try { await native('updateInstall'); } catch (e) { toast(e.message); }
    b.disabled = false; b.textContent = 'Update to ' + update;
  }, quiet);
  return b;
}
/* On the first screen after opening: shows a card if a newer version is out, and nothing if not. */
function updateCard() {
  const box = h('div', { hidden: true });
  const fill = () => { if (update) { box.hidden = false; box.replaceChildren(h('div.trouble', null, h('p', null, 'A new version of Vaultbound is ready.'), installButton())); } };
  if (!checked) checked = checkUpdate().catch(() => {});     // offline: try again next time the app opens
  checked.then(fill);
  return box;
}
function updateSettings() {
  const box = h('div.block'), line = t => h('p.soft.small', null, t);
  const draw = text => {
    const check = btn('Check for updates', async () => {
      check.disabled = true; check.textContent = 'Checking\u2026';
      try { const u = await checkUpdate(); draw(u.newer ? 'Version ' + u.latest + ' is ready.' : 'You have the newest version.'); } catch (e) { draw(e.message); }
    }, true);
    box.replaceChildren(h('h3', null, 'Updates'), h('p', null, 'Version ' + info.version), line(text), update ? installButton() : check);
  };
  draw(update ? 'Version ' + update + ' is ready.' : 'Vaultbound also checks each time it opens.');
  return box;
}

/* ---------- library ---------- */
async function home() {
  onBack = null; state = null; light('night'); closeSheet();
  try { info = await native('info'); } catch (e) { return show(h('div.page', null, h('h1', null, 'Vaultbound'), h('p', null, e.message))); }
  if (!info.vault || !info.hasKey) return setup();
  show(h('div.page', null, h('h1', null, 'Vaultbound'), h('p.soft', null, 'Reading your vault\u2026')));
  try { await vault.refresh(); } catch (e) {
    return show(h('div.page', null, h('h1', null, 'Vaultbound'), h('p', null, e.message), btn('Choose the vault folder', pickVault)));
  }
  const stories = vault.stories().sort((a, b) => b.note.mtime - a.note.mtime), lore = vault.loreNotes().length;
  const opened = prefs.get('opened', {});
  stories.sort((a, b) => (opened[b.dir] || 0) - (opened[a.dir] || 0));
  show(h('div.page', null,
    h('div.bar', null, h('h1.grow', null, 'Vaultbound'), icon('gear', 'Settings', settings)), updateCard(),
    stories.length ? h('div', null, stories.map(s => h('button.story-row', { onclick: () => openStory(s.dir) },
      h('h2', null, s.dir.split('/').pop()), h('p.soft.small', null, premise(s.note))))) :
      h('p', null, 'No stories in this vault yet. Answer five questions and Claude builds a world from what you say.'),
    btn('Start a new story', newStory),
    h('p.soft.small', null, 'Vault: ' + info.vault + '. ' + (lore ? lore + (lore === 1 ? ' note' : ' notes') + ' of your own can shape new stories.' : 'Any notes you write outside the story folders can shape new stories.'))));
}
function premise(note) {
  const p = note.body.split('\n').find(l => l.trim() && !l.startsWith('#')) || '';
  return plain(p);
}
const plain = t => t.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\*\*/g, '');
async function pickVault() {
  try { info = await native('pickVault'); vault.notes.clear(); home(); } catch (e) { toast(e.message); }
}
function keyField(after) {
  const input = h('input.field', { type: 'password', placeholder: 'Paste your API key', autocomplete: 'off', spellcheck: false, 'aria-label': 'Claude API key' });
  const save = async () => {
    try { info = await native('setKey', { key: input.value }); input.value = ''; toast('Key saved on this ' + device() + '.'); after(); } catch (e) { toast(e.message); }
  };
  return h('div', null, input, h('div', { style: 'margin-top:12px' }, btn('Save key', save)),
    h('button.link', { onclick: () => native('openConsole').catch(e => toast(e.message)) }, 'Get a key from the Claude Console'));
}
function setup() {
  show(h('div.page', null, h('h1', null, 'Vaultbound'), h('p', null, 'A story told by Claude and remembered in your Obsidian vault.'), updateCard(),
    h('ol.steps', null,
      h('li' + (info.vault ? '.done' : ''), null, h('h3', null, info.vault ? 'Vault: ' + info.vault : 'Choose your vault'),
        info.vault ? null : h('p', null, onPC() ? 'In Obsidian, create a new vault for your stories. Then choose that vault\'s folder here.' : 'In Obsidian, create a vault for your stories and store it on the device, not in app storage. Then pick that folder here.'),
        btn(info.vault ? 'Choose a different folder' : 'Choose folder', pickVault, !!info.vault)),
      h('li' + (info.hasKey ? '.done' : ''), null, h('h3', null, info.hasKey ? 'API key saved' : 'Add your Claude API key'),
        info.hasKey ? null : h('p', null, 'Claude writes the story, billed to your API account. The key is encrypted on this ' + device() + '. Setting a monthly limit in the Console is a good idea.'),
        info.hasKey ? null : keyField(home)))));
}

/* ---------- a new story ---------- */
function newStory() {
  const answers = []; onBack = home;
  let lore = [];
  const ask1 = async () => {
    const i = answers.length;
    if (i >= E.QUESTION_TOPICS.length) return finish();
    const page = h('div.page', null, h('div.bar', null, icon('back', 'Back to stories', leave), h('p.soft.grow', null, 'Question ' + (i + 1) + ' of ' + E.QUESTION_TOPICS.length)));
    if (i) page.append(h('div.told', null, answers.map(a => h('p.small.soft', null, a.a))));
    const area = h('div', { style: 'display:grid;gap:18px' }, h('p.soft', null, 'Thinking of what to ask\u2026'));
    page.append(area); show(page);
    let q;
    try { q = i === 0 ? E.FIRST_QUESTION : await ask(E.questionRequest(model(), answers, lore)); }
    catch (e) { if (page.isConnected) area.replaceChildren(trouble(e, ask1)); return; }
    if (!page.isConnected) return;
    const box = h('textarea.field', { rows: 2, placeholder: 'Or answer in your own words', 'aria-label': 'Your answer', oninput: grow });
    const take = a => { a = a.trim(); if (!a) return box.focus(); answers.push({ q: q.question, a }); if (i === 0) lore = E.loreText(vault, a) || []; ask1(); };
    area.replaceChildren(h('h2', null, q.question),
      h('div.answers', null, q.options.slice(0, 4).map(o => h('button.choice', { onclick: () => take(o) }, h('span.say', null, o)))),
      box, btn('Continue', () => take(box.value)),
      ...(i ? [h('button.link', { onclick: () => { answers.pop(); ask1(); } }, 'Change my last answer')] : []));
  };
  const leave = () => { stopAsking(); home(); };
  onBack = leave;
  const finish = () => {
    const opt = { intensity: 'adventure', death: 'goes on', dice: false };
    const pick = (key, list) => {
      const wrap = h('div.toggle');
      const draw = () => wrap.replaceChildren(...list.map(([v, t]) => h('button.choice' + (opt[key] === v ? '.on' : ''), { onclick: () => { opt[key] = v; draw(); }, 'aria-pressed': String(opt[key] === v) }, h('span.say', null, t))));
      draw(); return wrap;
    };
    const name = h('input.field', { id: 'hero', placeholder: 'Leave empty to be named', maxLength: 40, autocomplete: 'off' });
    show(h('div.page', null, h('div.bar', null, icon('back', 'Back to stories', leave)), h('h2', null, 'Before it begins'),
      h('div', null, h('label', { htmlFor: 'hero' }, 'Hero\'s name'), name),
      h('div', null, h('label', null, 'Tone'), pick('intensity', [['gentle', 'Gentle'], ['adventure', 'Adventure'], ['dark', 'Dark']])),
      h('div', null, h('label', null, 'If the hero falls to 0 HP'), pick('death', [['goes on', 'The story goes on'], ['final', 'They can die']])),
      h('div', null, h('label', null, 'Dice rolls'), pick('dice', [[false, 'Off'], [true, 'On']]), h('p.soft.small', { style: 'margin-top:8px' }, 'You can change this later in the story menu.')),
      lore.length ? h('p.soft.small', null, 'Drawing on your notes: ' + lore.map(p => p.note.name).join(', ') + '. Add "private: true" to a note\'s properties to keep it out.') : null,
      btn('Create the world', () => forge(Object.assign(opt, { heroName: name.value.trim(), answers }))),
      h('button.link', { onclick: () => { answers.pop(); ask1(); } }, 'Change my last answer')));
  };
  const forge = async set => {
    const names = h('div.names', { 'aria-live': 'polite' }), line = h('p.soft', null, 'Building the world from your answers. This can take a minute.');
    const page = h('div.page', null, h('h2', null, 'Creating your world'), line, names); show(page);
    let seen = 0;
    try {
      const out = await ask(E.forgeRequest(model(), set, lore, vault.stories().map(s => s.dir)), text => {
        const found = [...text.matchAll(/"(?:title|name)"\s*:\s*"((?:[^"\\]|\\.)+)"/g)];
        if (found.length < seen) { seen = 0; names.replaceChildren(); }
        for (; seen < found.length; seen++) { let n; try { n = JSON.parse('"' + found[seen][1] + '"'); } catch (e) { continue; } names.append(h('span', null, n)); }
      });
      line.textContent = 'Writing it into your vault\u2026';
      state = await E.createStory(vault, set, out);
      if (page.isConnected) storyScreen();
    } catch (e) { if (page.isConnected) page.append(trouble(e, () => forge(set))); }
  };
  ask1();
}
const grow = e => { const t = e.target; t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
function trouble(e, again, label) {
  return h('div.trouble', { role: 'alert' }, h('p', null, explain(e)), btn(label || 'Try again', again), e.status === 401 || !info.hasKey ? btn('Open Settings', settings, true) : null);
}

/* ---------- the story ---------- */
async function openStory(dir) {
  try { state = await E.loadStory(vault, dir); storyScreen(); } catch (e) { toast(e.message); }
}
let tale, foot, working = false;
function storyScreen() {
  onBack = () => { if (working) toast('Wait for this passage to finish, or press Stop.'); else home(); };
  prefs.set('opened', Object.assign(prefs.get('opened', {}), { [state.dir]: Date.now() }));
  tale = h('div.tale'); foot = h('div.turn');
  const head = h('div.head', null, h('div.bar', null, icon('back', 'Back to stories', () => onBack()), h('button.grow.where', { onclick: () => noteByName(state.place) }), h('button.life', { onclick: heroSheet, 'aria-label': 'Hero sheet' }), icon('menu', 'Story menu', storyMenu)));
  show(head, tale);
  if (state.turns[0].n > 0) tale.append(h('p.soft.small', null, 'Earlier passages are in the Chapters folder of your vault.'));
  else tale.append(h('h1', null, state.title));
  state.turns.forEach(t => tale.append(turnView(t)));
  tale.append(foot); drawHead(); drawFoot();
  const last = tale.children[tale.children.length - 2];
  if (state.turns.length > 1) last.scrollIntoView();
}
function drawHead() {
  light(state.time);
  $('.where').textContent = state.place;
  const l = $('.life'), hp = state.hero;
  l.replaceChildren(h('i', { style: '--hp:' + Math.round(100 * hp.hp / hp.max_hp) + '%' }), hp.hp + '/' + hp.max_hp);
  l.classList.toggle('low', hp.hp <= hp.max_hp / 4);
}
const DIE = 'M50 4L93 29V83L50 108L7 83V29ZM50 26L82 78H18ZM50 4V26M93 29L50 26L7 29M93 29L82 78L93 83M7 29L18 78L7 83M82 78L50 108L18 78';
const die = (n, cls) => h('div.die' + (cls || ''), null, svg('0 0 100 112', DIE), h('b', null, n));
function rollView(r) {
  const o = r.outcome[0].toUpperCase() + r.outcome.slice(1);
  return h('div.rolled', null, die(r.d20), h('div', null, h('b', null, o), h('div.soft', null, E.STAT_NAMES[r.stat] + (r.talent ? ', ' + r.talent : '') + ': ' + r.d20 + (r.bonus < 0 ? ' \u2212 ' : ' + ') + Math.abs(r.bonus) + ' = ' + r.total + ' against ' + r.dc)));
}
const noteName = p => p.split('/').pop().replace(/\.md$/i, '');
function turnView(t) {
  const links = (label, paths) => paths.length ? h('p.kept', null, label + ' ', paths.flatMap((p, i) => [i ? ', ' : null, h('button', { onclick: () => noteSheet(p) }, noteName(p))])) : null;
  const saved = t.saved || [];
  return h('article.turn', null, t.chapter ? h('h2', null, t.chapter) : null, t.action ? h('p.did', null, t.action) : null, t.roll ? rollView(t.roll) : null,
    h('p.passage', null, t.story), t.changes && t.changes.length ? h('p.changes', null, t.changes.join(' \u00b7 ')) : null,
    h('div', null, links('Remembered from your vault:', t.remembered || []), links('Added to your vault:', saved.filter(s => s.isNew).map(s => s.path)), links('Updated:', saved.filter(s => !s.isNew).map(s => s.path))));
}
function drawFoot() {
  const last = state.turns[state.turns.length - 1];
  if (state.pendingLevel) return foot.replaceChildren(levelView());
  if (state.over) return foot.replaceChildren(h('h2', null, 'The end'), h('p.soft', null, 'The whole tale is in your vault, in the Chapters folder of ' + state.dir + '.'), btn('Back to stories', home));
  if (last.roll_request && state.dice) {
    const c = last.roll_request, need = c.dc - E.checkBonus(state.hero, c);
    const d = die('?', '.big');
    const go = btn('Roll', async () => {
      go.disabled = true;
      const r = E.makeRoll(state.hero, c); await tumble(d, r.d20);
      play({ action: '', roll: r });
    });
    return foot.replaceChildren(h('div.moment', null, d, h('div', null, h('p', null, h('b', null, E.STAT_NAMES[c.stat] + ' check')), c.reason ? h('p.small', null, c.reason) : null, h('p.small.soft', null, odds(need)), go)));
  }
  const box = h('textarea.field', { rows: 1, placeholder: 'Or do something else', 'aria-label': 'What do you do?', oninput: grow, onkeydown: e => { if (onPC() && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } });
  const go = () => { const a = box.value.trim(); if (a) play({ action: a, roll: null }); else box.focus(); };
  const choices = last.roll_request ? [{ text: 'Go through with it', check: null }] : last.choices;   // dice were turned off mid-roll
  foot.replaceChildren(h('div.answers', null, choices.map(c => {
    const need = c.check && state.dice ? c.check.dc - E.checkBonus(state.hero, c.check) : 0;
    return h('button.choice', { onclick: () => choose(c) }, h('span.say', null, c.text), c.check && state.dice ? h('span.odds', null, h('b', null, Math.min(20, Math.max(2, need)) + '+'), E.STAT_NAMES[c.check.stat]) : null);
  })), h('div.compose', null, box, btn('Do it', go)));
}
const odds = need => 'You need ' + Math.min(20, Math.max(2, need)) + ' or higher on the die.';
async function tumble(d, result) {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    d.classList.add('spin');
    for (let i = 0; i < 9; i++) { $('b', d).textContent = 1 + Math.floor(Math.random() * 20); await new Promise(r => setTimeout(r, 80)); }
    d.classList.remove('spin');
  }
  $('b', d).textContent = result; await new Promise(r => setTimeout(r, 650));
}
async function choose(c) {
  if (working) return;
  if (!c.check || !state.dice) return play({ action: c.text, roll: null });
  working = true;
  const r = E.makeRoll(state.hero, c.check), d = die('?', '.big');
  foot.replaceChildren(h('div.moment', null, d, h('div', null, h('p', null, c.text), h('p.small.soft', null, E.STAT_NAMES[c.check.stat] + ' check. ' + odds(c.check.dc - E.checkBonus(state.hero, c.check))))));
  await tumble(d, r.d20); working = false;
  play({ action: c.text, roll: r });
}
async function play(input) {
  if (working) return;
  working = true;
  const live = h('p.passage.live'), wait = h('p.soft', null, 'Looking through your notes\u2026');
  const stop = h('button.link', { onclick: stopAsking }, 'Stop');
  const view = h('article.turn', null, input.action ? h('p.did', null, input.action) : null, input.roll ? rollView(input.roll) : null, wait, live, stop);
  live.hidden = true; foot.replaceChildren(view);
  foot.style.minHeight = '100vh'; view.scrollIntoView({ block: 'start' });   // read each passage from its top
  let at = window.scrollY; requestAnimationFrame(() => { at = window.scrollY; });
  try {
    await vault.refresh();                                   // pick up anything changed in Obsidian
    E.heroFromNote(state, vault.notes.get(state.dir + '/Hero.md'));
    const old = E.needsDigest(state, vault);
    if (old) {
      wait.textContent = 'Condensing older events\u2026';
      const d = await ask(E.digestRequest(model(), state, old));
      state.digest = d.digest; state.digestThrough = old[old.length - 1].n; await E.writeSave(vault, state);
    }
    const { req, remembered } = E.turnRequest(model(), state, vault, input);
    wait.textContent = remembered.length ? 'Remembering ' + remembered.map(noteName).slice(0, 5).join(', ') + '\u2026' : 'The storyteller is thinking\u2026';
    const out = await ask(req, text => {
      const s = E.partialString(text, 'story');
      live.hidden = !s; wait.hidden = !!s; live.textContent = s;
    });
    stop.remove(); live.classList.remove('live');
    state = await E.applyTurn(vault, state, input, out, remembered);
    working = false;
    if (!foot.isConnected) return;
    const stayed = Math.abs(window.scrollY - at) < 40, done = turnView(state.turns[state.turns.length - 1]);
    foot.before(done); drawHead(); drawFoot(); foot.style.minHeight = '';
    if (stayed) done.scrollIntoView({ block: 'start' });
  } catch (e) {
    working = false; foot.style.minHeight = '';
    if (!foot.isConnected) return;
    // The roll stands: trying again keeps the same die result
    foot.replaceChildren(input.action ? h('p.did', null, input.action) : '', input.roll ? rollView(input.roll) : '', trouble(e, () => play(input)),
      input.roll ? '' : btn('Do something else', drawFoot, true));
  }
}
function levelView() {
  return h('div.block', null, h('h2', null, 'You reach level ' + (state.hero.level + 1)), h('p', null, 'Pick a stat to raise by 1. You also gain health.'),
    h('div.stats', null, E.STATS.map(s => h('button', { disabled: state.hero.stats[s] >= 20, onclick: async () => {
      try { state = await E.levelUp(vault, state, s); drawHead(); drawFoot(); } catch (e) { toast(e.message); }
    } }, h('b', null, state.hero.stats[s]), E.STAT_NAMES[s]))));
}

/* ---------- sheets ---------- */
function openSheet(title, kids, back) {
  sheet.back = back || null; sheet.hidden = false; document.body.style.overflow = 'hidden';
  sheet.replaceChildren(h('div.page', null, h('div.bar', null, h('h2.grow', null, title), icon(back ? 'back' : 'close', back ? 'Back' : 'Close', () => back ? back() : closeSheet())), kids));
  sheet.scrollTop = 0;
}
function closeSheet() { sheet.hidden = true; sheet.back = null; sheet.replaceChildren(); document.body.style.overflow = ''; }
function heroSheet() {
  const x = state.hero, list = (t, a, none) => h('div.block', null, h('h3', null, t), a.length ? a.map(i => h('p', null, i)) : h('p.soft', null, none));
  openSheet(x.name, [
    h('p', null, 'Level ' + x.level + ' \u00b7 ' + x.hp + ' of ' + x.max_hp + ' HP \u00b7 ' + x.gold + ' gold'),
    h('div.stats', null, E.STATS.map(s => h('div', null, h('b', null, (E.mod(x.stats[s]) < 0 ? '\u2212' : '+') + Math.abs(E.mod(x.stats[s]))), E.STAT_NAMES[s] + ' ' + x.stats[s]))),
    x.conditions.length ? list('Conditions', x.conditions) : null, list('Talents', x.talents, 'None'), state.dice ? h('p.soft.small', null, 'A talent that fits adds +' + E.proficiency(x.level) + ' to a roll.') : null, list('Carrying', x.items, 'Nothing'),
    btn('Read ' + x.name + '\'s note', () => noteSheet(state.dir + '/Hero.md', heroSheet), true)]);
}
function journal() {
  const notes = vault.storyNotes(state.dir), T = { quest: 'Quests', character: 'People', place: 'Places', faction: 'Factions', item: 'Items', lore: 'Lore' };
  const by = Object.entries(T).map(([k, t]) => [t, notes.filter(n => n.path.startsWith(state.dir + '/' + E.FOLDERS[k] + '/')).sort((a, b) => a.name.localeCompare(b.name))]).filter(x => x[1].length);
  openSheet('Journal', by.map(([t, l]) => h('div', null, h('h3', null, t), l.map(n => h('button.note-row', { onclick: () => noteSheet(n.path, journal) }, n.name, h('span.soft.small', null, n.fm.status && n.fm.status !== 'known' ? n.fm.status : ''))))), storyMenu);
}
function noteByName(name) {
  const n = vault.storyNotes(state.dir).find(x => x.name.toLowerCase() === String(name).toLowerCase());
  if (n) noteSheet(n.path); else toast('There is no note for ' + name + ' yet.');
}
function noteSheet(path, back) {
  const n = vault.notes.get(path);
  if (!n) return toast('That note isn\'t in the vault any more.');
  const md = h('div.md'); let ul = null;
  for (const raw of n.body.split('\n')) {
    const l = plain(raw).trim();
    if (!l) { ul = null; continue; }
    if (l.startsWith('- ')) { if (!ul) md.append(ul = h('ul')); ul.append(h('li', null, l.slice(2).replace(/^\(\d+\) /, ''))); continue; }
    ul = null;
    const m = /^(#+) (.*)/.exec(l);
    if (m) { if (m[1].length > 1) md.append(h('h3', null, m[2])); } else md.append(h('p', null, l));
  }
  openSheet(n.name, [n.fm.status ? h('p.soft', null, n.fm.status) : null, md, btn('Open in Obsidian', () => native('openNote', { path: path.replace(/\.md$/i, '') }).catch(e => toast(e.message)), true)], back);
}
function storyMenu() {
  openSheet(state.title, [
    btn('Journal', journal, true),
    btn('Hero sheet', heroSheet, true),
    btn('Guide the storyteller', () => noteSheet(state.dir + '/Story.md', storyMenu), true),
    h('p.soft.small', null, 'Write under "My directions" in the Story note in Obsidian, such as "more mysteries, fewer fights". It counts from your next turn.'),
    h('div.block', null, h('h3', null, 'Dice rolls'), h('div.toggle', null, [[false, 'Off'], [true, 'On']].map(([v, t]) => h('button.choice' + (!!state.dice === v ? '.on' : ''), { 'aria-pressed': String(!!state.dice === v), onclick: () => dice(v) }, h('span.say', null, t)))),
      h('p.soft.small', null, state.dice ? 'Risky actions are decided by a d20 and your stats.' : 'Claude decides how risky actions turn out, based on your hero and the situation.')),
    state.undo ? btn('Take back the last turn', undo, true) : null,
    btn('Settings', settings, true), btn('Back to stories', () => { closeSheet(); onBack(); }, true)]);
}
async function dice(on) {
  if (working) return toast('Wait for this passage to finish.');
  if (!!state.dice === on) return;
  working = true;
  try { state = await E.setDice(vault, state, on); working = false; drawFoot(); storyMenu(); } catch (e) { working = false; toast(e.message); }
}
async function undo() {
  if (working) return toast('Wait for this passage to finish.');
  working = true;
  try {
    const r = await E.takeBack(vault, state); state = r.state; working = false; closeSheet(); storyScreen();
    toast(r.kept.length ? 'Taken back, except notes you edited since: ' + r.kept.map(noteName).join(', ') + '.' : 'Last turn taken back.');
  } catch (e) { working = false; toast(e.message); }
}
function settings() {
  const draw = () => openSheet('Settings', [
    h('div.block', null, h('h3', null, 'Storyteller'), h('div.answers', null, Object.entries(E.MODELS).map(([id, m]) => h('button.choice' + (id === model() ? '.on' : ''), { 'aria-pressed': String(id === model()), onclick: () => { prefs.set('model', id); draw(); } }, h('span.say', null, h('b', null, m.name), h('br'), h('span.soft.small', null, m.about))))),
    h('p.small', null, 'Spent so far: about $' + prefs.get('spent', 0).toFixed(2) + '. The Claude Console shows the exact amount.')),
    h('div.block', null, h('h3', null, 'Page color'), h('div.toggle', null, [[false, 'Follow the story'], [true, 'Always dark']].map(([v, t]) => h('button.choice' + (prefs.get('dark', false) === v ? '.on' : ''), { 'aria-pressed': String(prefs.get('dark', false) === v), onclick: () => { prefs.set('dark', v); light(state ? state.time : 'night'); draw(); } }, h('span.say', null, t))))),
    h('div.block', null, h('h3', null, 'Vault'), h('p', null, info.vault || 'None chosen'), h('p.soft.small', null, 'Notes that fit the scene are sent to Claude with each turn. Add "private: true" to a note\'s properties and it is never sent.'), btn('Choose a different folder', () => { if (working) return toast('Wait for this passage to finish.'); pickVault(); }, true)),
    h('div.block', null, h('h3', null, 'Claude API key'), h('p', null, info.hasKey ? 'Saved on this ' + device() : 'Not set'), keyField(draw),
      info.hasKey ? h('button.link', { onclick: async () => { try { info = await native('clearKey'); draw(); } catch (e) { toast(e.message); } } }, 'Remove the key') : null),
    updateSettings()]);
  draw();
}
home();
