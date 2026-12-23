/* node --test tests/ */
const test = require('node:test'), assert = require('node:assert');
const E = require('../app/src/main/assets/engine.js');
function mem(files) {
  const m = new Map(Object.entries(files || {})), t = new Map(); let clock = 1;
  for (const k of m.keys()) t.set(k, clock);
  return { m, edit(p, x) { m.set(p, x); t.set(p, ++clock); },
    async list() { return [...m].map(([path, x]) => ({ path, mtime: t.get(path), size: x.length })); },
    async readMany(ps) { const o = {}; for (const p of ps) if (m.has(p)) o[p] = m.get(p); return o; },
    async write(p, x) { m.set(p, x); t.set(p, ++clock); }, async remove(p) { m.delete(p); } };
}
const FORGE = require('./fixtures.js').forge, TURN = o => Object.assign(JSON.parse(JSON.stringify(require('./fixtures.js').turn)), o);
const SETUP = { dice: true, intensity: 'adventure', death: 'goes on', heroName: '', answers: [{ q: 'World?', a: 'A drowned kingdom' }] };
async function start(files) { const io = mem(files), v = new E.Vault(io); await v.refresh(); const st = await E.createStory(v, SETUP, FORGE); await v.refresh(); return { io, v, st }; }

test('dice are fair-ranged and outcomes are right', () => {
  const seen = new Set(); for (let i = 0; i < 4000; i++) seen.add(E.rollDie(20));
  assert.equal(seen.size, 20); assert.equal(Math.min(...seen), 1); assert.equal(Math.max(...seen), 20);
  const hero = { level: 5, stats: { str: 8 }, talents: ['Climbing'] };
  assert.equal(E.checkBonus(hero, { stat: 'str', talent: 'climbing' }), 2);
  assert.equal(E.makeRoll(hero, { stat: 'str', dc: 12, talent: 'Climbing' }, 10).outcome, 'success');
  assert.equal(E.makeRoll(hero, { stat: 'str', dc: 12, talent: 'Made up' }, 10).outcome, 'failure');
  assert.equal(E.makeRoll(hero, { stat: 'str', dc: 25, talent: '' }, 20).outcome, 'critical success');
});
test('properties round-trip and unknown ones survive', () => {
  const src = '---\ntags: [a, "b, c"]\nhp: 5\nitems:\n  - rope\n  - "key: old"\nmine: keep\n---\nBody\n---\nstill body\n';
  const p = E.parseNote(src); assert.deepEqual(p.fm.tags, ['a', 'b, c']); assert.deepEqual(p.fm.items, ['rope', 'key: old']);
  const out = E.setProps(src, { hp: 9, items: ['x: "y"', 'yes', '12'] }), q = E.parseNote(out);
  assert.equal(q.fm.hp, '9'); assert.deepEqual(q.fm.items, ['x: "y"', 'yes', '12']); assert.equal(q.fm.mine, 'keep'); assert.equal(q.body, p.body);
  assert.equal(E.parseNote(E.setProps('no head', { a: 1 })).body, 'no head');
  assert.equal(E.parseNote('---\r\na: 1\r\n---\r\nhi').fm.a, '1');
});
test('sections append in place and keep player text', () => {
  const t = E.appendToSection('x\n\n## Events\n- a\n\n## My notes\nmine\n', 'Events', '- b');
  assert.equal(t, 'x\n\n## Events\n- a\n- b\n\n## My notes\nmine\n');
});
test('names are safe for Android and Obsidian', () => {
  assert.equal(E.safeName('../a/b:c?'), 'a b c'); assert.equal(E.safeName('...'), 'Unnamed'); assert.equal(E.safeName('Con'), 'Con_'); assert.equal(E.safeName('Connor'), 'Connor'); assert.equal(E.safeName('The [Old] #Mill|x'), 'The Old Mill x');
});
test('partial story text is readable at every cut', () => {
  const full = JSON.stringify({ story: 'He said \u201chi\u201d \\ "quote"\nNew \u2014 line \u{1F409}', x: 1 }), esc = full.replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  for (const s of [full, esc]) { let prev = ''; for (let i = 0; i <= s.length; i++) { const p = E.partialString(s.slice(0, i), 'story'); assert.ok(p.startsWith(prev)); prev = p; } assert.equal(prev, JSON.parse(full).story); }
});
test('links: first mention, longest name, no nesting', () => {
  const n = ['Mira Voss', 'Mira', 'Old Mill'].map(name => ({ name }));
  assert.equal(E.linkify('Mira Voss left the old mill. Old Mill, Mira.', n), '[[Mira Voss]] left the [[Old Mill|old mill]]. Old Mill, [[Mira]].');
});
test('a new story writes linked notes and can be loaded', async () => {
  const { io, v, st } = await start();
  assert.ok(io.m.has(st.dir + '/Story.md')); assert.ok(io.m.has(st.dir + '/Chapters/Chapter 01.md'));
  assert.equal(v.stories().length, 1); assert.match(io.m.get(st.dir + '/Chapters/Chapter 01.md'), /\[\[/);
  const re = await E.loadStory(v, st.dir); assert.deepEqual(re.hero, st.hero);
  const two = await E.createStory(v, SETUP, FORGE); assert.equal(two.dir, st.dir + ' 2');
});
test('a turn changes the hero, notes and chapter; undo restores every file', async () => {
  const { io, v, st } = await start(); const snap = new Map(io.m);
  const s2 = await E.applyTurn(v, st, { action: 'Ask Bram', roll: null }, TURN({}), []);
  assert.equal(s2.hero.hp, st.hero.hp - 3); assert.ok(s2.hero.items.includes('Tide key')); assert.equal(s2.count, 2); assert.equal(st.count, 1);
  assert.match(io.m.get(st.dir + '/Characters/Bram Oake.md'), /## Events\n- \(1\) .*/); assert.ok(io.m.has(st.dir + '/Characters/Sister Ilse.md'));
  const r = await E.takeBack(v, JSON.parse(io.m.get(st.dir + '/save.json')));
  assert.deepEqual(r.kept, []); snap.delete(st.dir + '/save.json'); io.m.delete(st.dir + '/save.json');
  assert.deepEqual([...io.m].sort(), [...snap].sort());
});
test('edits made in Obsidian win and are never overwritten', async () => {
  const { io, v, st } = await start(), hero = st.dir + '/Hero.md', bram = st.dir + '/Characters/Bram Oake.md';
  io.edit(hero, io.m.get(hero).replace(/^gold: .*/m, 'gold: 500')); io.edit(bram, io.m.get(bram) + 'He is my cousin.\n');
  await v.refresh(); E.heroFromNote(st, v.notes.get(hero)); assert.equal(st.hero.gold, 500);
  const { req } = E.turnRequest('claude-sonnet-5-6', st, v, { action: 'I talk to Bram', roll: null });
  assert.match(req.messages.at(-1).content, /my cousin/);
  const s2 = await E.applyTurn(v, st, { action: 'x' }, TURN({}), []); assert.match(io.m.get(bram), /my cousin/);
  io.edit(bram, io.m.get(bram) + 'Later edit.\n');
  const r = await E.takeBack(v, s2); assert.deepEqual(r.kept, [bram]); assert.match(io.m.get(bram), /Later edit/);
});
test('private notes and other stories are never sent', async () => {
  const { v, st, io } = await start({ 'World/Bells.md': 'The bell towers ring for drowned kings.', 'Diary.md': '---\nprivate: true\n---\nBram secret diary bells' });
  io.edit('Other/Story.md', '---\ntype: story\n---\nx'); io.edit('Other/Characters/Bram Oake.md', 'WRONG BRAM');
  const p = st.dir + '/Characters/Bram Oake.md'; await v.refresh();
  const a = JSON.stringify(E.turnRequest('claude-sonnet-5-6', st, v, { action: 'Bram, tell me why the bell towers ring for drowned kings' }));
  assert.match(a, /ring for drowned kings\./); assert.doesNotMatch(a, /secret diary|WRONG BRAM/);
  io.edit(p, E.setProps(io.m.get(p), { private: true })); await v.refresh();
  assert.ok(!E.turnRequest('claude-sonnet-5-6', st, v, { action: 'Bram' }).remembered.includes(p));
  await E.applyTurn(v, st, { action: 'x' }, TURN({}), []); assert.doesNotMatch(io.m.get(p), /\(1\)/);
});
test('long stories: messages alternate, prefix stays cacheable, older turns become chronicle', async () => {
  let { v, st } = await start(), prev = null, same = 0;
  for (let i = 1; i < 75; i++) {
    st = await E.applyTurn(v, st, { action: 'Act ' + i }, TURN({ recap: 'Event ' + i + ' happened.', story: 'Passage ' + i }), []);
    const { req } = E.turnRequest('claude-sonnet-5-6', st, v, { action: 'next' });
    req.messages.forEach((m, k) => assert.equal(m.role, k % 2 ? 'assistant' : 'user')); assert.equal(req.messages.at(-1).role, 'user');
    assert.ok(req.messages.length <= 41); assert.ok(req.messages.length >= Math.min(st.count, 10) * 2);
    const strip = x => JSON.stringify(x).replace(/,"cache_control":\{"type":"ephemeral"\}/g, '');
    if (prev && strip(req.system) === strip(prev.system) && prev.messages.slice(0, -1).every((m, k) => strip(m) === strip(req.messages[k]))) same++;
    prev = req;
  }
  assert.ok(same >= 60, 'cache-friendly turns: ' + same);
  assert.ok(st.turns.length <= 40); assert.match(prev.system[1].text, /Event 5 happened/); assert.doesNotMatch(prev.system[1].text, /Event 74/);
  const old = E.needsDigest(st, v); assert.ok(old.length > 40); st.digest = 'DIGEST'; st.digestThrough = old.at(-1).n;
  assert.equal(E.needsDigest(st, v), null); assert.match(E.turnRequest('claude-sonnet-5-6', st, v, { action: 'n' }).req.system[1].text, /DIGEST/);
});
test('request shape matches the API rules', async () => {
  const { v, st } = await start(), { req } = E.turnRequest('claude-sonnet-5-6', st, v, { action: 'go' });
  for (const k of ['temperature', 'top_p', 'top_k', 'thinking']) assert.ok(!(k in req));
  const walk = s => { if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); } if (s.items) walk(s.items); };
  walk(req.output_config.format.schema); assert.equal(req.stream, true);
});
test('dice off: no checks, no roll requests, and the switch survives take back', async () => {
  const io = mem(), v = new E.Vault(io); await v.refresh();
  let st = await E.createStory(v, Object.assign({}, SETUP, { dice: false }), FORGE);
  assert.ok(st.turns[0].choices.length === 3 && st.turns[0].choices.every(c => !c.check));
  const rules = s => E.turnRequest('claude-sonnet-5-6', s, v, { action: 'x' }).req.system[0].text;
  assert.match(rules(st), /No dice/); assert.doesNotMatch(rules(st), /the app rolls/);
  st = await E.applyTurn(v, st, { action: 'Leap' }, TURN({ roll: { needed: true, stat: 'dex', dc: 12, talent: '', reason: 'x' } }), []);
  assert.equal(st.turns.at(-1).roll_request, null); assert.equal(st.turns.at(-1).choices.length, 3);
  st = await E.setDice(v, st, true); assert.match(rules(st), /the app rolls/);
  assert.equal((await E.takeBack(v, st)).state.dice, true);
  delete st.dice; assert.match(rules(st), /No dice/);
  assert.match(JSON.stringify(E.forgeRequest('m', { dice: false, answers: [], intensity: 'dark' }, [], [])), /Always stat/);
  assert.match(JSON.stringify(E.forgeRequest('m', { dice: true, answers: [], intensity: 'dark' }, [], [])), /If an option is risky/);
});
test('roll requests hide choices; endings close the story; level up works', async () => {
  let { v, st } = await start();
  st = await E.applyTurn(v, st, { action: 'Leap' }, TURN({ roll: { needed: true, stat: 'dex', dc: 99, talent: '', reason: 'The gap is wide' } }), []);
  assert.equal(st.turns.at(-1).roll_request.dc, 25); assert.equal(st.turns.at(-1).choices.length, 0);
  const t = TURN({ story_over: true }); t.hero.level_up = true; t.hero.hp_change = -999;
  st = await E.applyTurn(v, st, { action: '' }, t, []); assert.equal(st.hero.hp, 0); assert.ok(st.over && st.pendingLevel);
  const l = await E.levelUp(v, st, 'con'); assert.equal(l.hero.level, 2); assert.equal(l.hero.stats.con, st.hero.stats.con + 1);
});
