/* Vaultbound engine: everything that isn't the screen.
   Dice, reading and writing Obsidian notes, choosing which notes to remember,
   and building the requests to Claude. Runs in the app and in Node (tests). */
(function (root) {
'use strict';

const STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const STAT_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const TIMES = ['dawn', 'day', 'dusk', 'night', 'underground'];
const NOTE_TYPES = ['character', 'place', 'faction', 'item', 'lore', 'quest'];
const FOLDERS = { character: 'Characters', place: 'Places', faction: 'Factions', item: 'Items', lore: 'Lore', quest: 'Quests' };
const NOTE_BUDGET = 9000;      // characters of notes sent with one turn
const NOTE_MAX = 1500;         // characters of any single note
const WINDOW_MIN = 10;         // turns always sent word for word
const WINDOW_STEP = 10;        // older turns drop out in steps, so the prompt cache keeps working
const KEEP_TURNS = 40;         // turns kept in save.json (chapters hold the full text)
const DIGEST_AT = 40;          // chronicle lines before older ones are condensed

/* ---------- dice and stats ---------- */
function mod(score) { return Math.floor((score - 10) / 2); }
function proficiency(level) { return 2 + Math.floor((Math.max(1, level) - 1) / 4); }
function rollDie(sides) {
  const c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
  if (c && c.getRandomValues) {
    const limit = Math.floor(0x100000000 / sides) * sides, a = new Uint32Array(1);
    do { c.getRandomValues(a); } while (a[0] >= limit);
    return 1 + (a[0] % sides);
  }
  return 1 + Math.floor(Math.random() * sides);
}
function clampInt(n, lo, hi, dflt) {
  n = Math.round(Number(n));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
function findTalent(hero, name) {
  const n = String(name || '').trim().toLowerCase();
  return n ? (hero.talents || []).find(t => t.toLowerCase() === n) || '' : '';
}
function checkBonus(hero, check) {
  return mod(hero.stats[check.stat]) + (findTalent(hero, check.talent) ? proficiency(hero.level) : 0);
}
function makeRoll(hero, check, forced) {
  const d20 = forced || rollDie(20), bonus = checkBonus(hero, check), total = d20 + bonus;
  let outcome = total >= check.dc ? 'success' : 'failure';
  if (d20 === 20) outcome = 'critical success';
  if (d20 === 1) outcome = 'critical failure';
  return { stat: check.stat, dc: check.dc, talent: findTalent(hero, check.talent), d20, bonus, total, outcome };
}
function rollText(r) {
  return STAT_NAMES[r.stat] + (r.talent ? ' (' + r.talent + ')' : '') + ' check: rolled ' + r.d20 +
    (r.bonus >= 0 ? ' + ' : ' - ') + Math.abs(r.bonus) + ' = ' + r.total + ' against ' + r.dc + ': ' + r.outcome;
}
/* A usable check, or null when no roll is needed. */
function cleanCheck(c) {
  if (!c || !STATS.includes(c.stat) || !(Number(c.dc) > 0)) return null;
  return { stat: c.stat, dc: clampInt(c.dc, 5, 25, 12), talent: String(c.talent || '') };
}

/* ---------- Markdown notes ---------- */
function unquote(v) {
  v = v.trim();
  if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); } }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
function splitList(s) {
  const out = []; let cur = '', q = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === '\\' && q === '"') cur += s[++i] || ''; else if (ch === q) q = ''; }
    else if ((ch === '"' || ch === "'") && !cur.trim()) { q = ch; cur += ch; }
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(unquote).filter(x => x !== '');
}
function splitNote(text) {
  text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n?---(?:\n|$)/.exec(text);
  return m ? { head: m[1], body: text.slice(m[0].length) } : { head: null, body: text };
}
function parseNote(text) {
  const { head, body } = splitNote(text), fm = {};
  let key = null;
  for (const line of (head || '').split('\n')) {
    const item = /^\s*-\s+(.*)$/.exec(line), kv = /^([A-Za-z_][\w -]*):\s*(.*)$/.exec(line);
    if (item && key) { if (!Array.isArray(fm[key])) fm[key] = []; const v = unquote(item[1]); if (v) fm[key].push(v); }
    else if (kv) {
      key = kv[1].trim(); const v = kv[2].trim();
      fm[key] = /^\[(?!\[).*\]$/.test(v) ? splitList(v.slice(1, -1)) : unquote(v);
    }
  }
  return { fm, body };
}
function yamlValue(v) {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  v = String(v);
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return v;
  return /^[A-Za-z][\w ',.()-]*$/.test(v) && !/^(true|false|null|yes|no|on|off)$/i.test(v) && !/\s$/.test(v) ? v : JSON.stringify(v);
}
function yamlEntry(k, v) {
  if (Array.isArray(v)) return v.length ? k + ':\n' + v.map(x => '  - ' + yamlValue(x)).join('\n') : k + ': []';
  return k + ': ' + yamlValue(v);
}
/* Change some properties and leave the rest of the note exactly as it was. */
function setProps(text, props) {
  const { head, body } = splitNote(text), left = Object.assign({}, props), out = [];
  let skipping = false;
  for (const line of (head === null || head === '' ? [] : head.split('\n'))) {
    const kv = /^([A-Za-z_][\w -]*):/.exec(line);
    if (kv) {
      const k = kv[1].trim(); skipping = k in props;
      if (skipping) { if (k in left) { out.push(yamlEntry(k, left[k])); delete left[k]; } continue; }
    } else if (skipping && /^(\s+|-\s)/.test(line)) continue;
    out.push(line);
  }
  for (const k of Object.keys(left)) out.push(yamlEntry(k, left[k]));
  return '---\n' + out.join('\n') + '\n---\n' + body;
}
/* Add a line at the end of a "## Heading" section, creating the section if needed. */
function appendToSection(text, heading, line) {
  const lines = text.replace(/\s+$/, '').split('\n');
  const at = lines.findIndex(l => l.trim().toLowerCase() === '## ' + heading.toLowerCase());
  if (at < 0) return lines.join('\n') + '\n\n## ' + heading + '\n' + line + '\n';
  let end = at + 1;
  while (end < lines.length && !/^#{1,2} /.test(lines[end])) end++;
  while (end > at + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, line);
  return lines.join('\n') + '\n';
}
function section(body, heading) {
  const lines = body.split('\n');
  const at = lines.findIndex(l => l.trim().toLowerCase() === '## ' + heading.toLowerCase());
  if (at < 0) return '';
  let end = at + 1;
  while (end < lines.length && !/^#{1,2} /.test(lines[end])) end++;
  return lines.slice(at + 1, end).join('\n').trim();
}
function safeName(name) {
  const n = String(name || '').replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) return n + '_';      // names Windows can't store
  return n || 'Unnamed';
}
function baseName(path) { return path.split('/').pop().replace(/\.md$/i, ''); }
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* ---------- the vault ---------- */
/* io = { list(): [{path, mtime, size}], readMany([paths]): {path: text}, write(path, text), remove(path) } */
class Vault {
  constructor(io) { this.io = io; this.notes = new Map(); this.others = new Set(); }
  async refresh() {
    const files = await this.io.list(), seen = new Set(), stale = [];
    this.others = new Set();
    for (const f of files) {
      if (!/\.md$/i.test(f.path)) { this.others.add(f.path); continue; }
      if (f.size > 200000) continue;
      seen.add(f.path);
      const have = this.notes.get(f.path);
      if (!have || have.mtime !== f.mtime || have.size !== f.size) stale.push(f);
    }
    for (const p of [...this.notes.keys()]) if (!seen.has(p)) this.notes.delete(p);
    for (let i = 0; i < stale.length; i += 60) {
      const part = stale.slice(i, i + 60), texts = await this.io.readMany(part.map(f => f.path));
      for (const f of part) if (typeof texts[f.path] === 'string') this.keep(f.path, texts[f.path], f.mtime, f.size);
    }
  }
  keep(path, text, mtime, size) {
    const { fm, body } = parseNote(text);
    this.notes.set(path, { path, name: baseName(path), fm, body, text, mtime, size });
  }
  /* Always re-read just before changing a note, so edits made in Obsidian are kept. */
  async fresh(path) {
    const t = (await this.io.readMany([path]))[path];
    return typeof t === 'string' ? t : null;
  }
  async write(path, text) { await this.io.write(path, text); if (/\.md$/i.test(path)) this.keep(path, text, -1, -1); }
  async remove(path) { await this.io.remove(path); this.notes.delete(path); }
  stories() {
    return [...this.notes.values()].filter(n => n.name === 'Story' && n.fm.type === 'story')
      .map(n => ({ dir: n.path.slice(0, -'/Story.md'.length), note: n })).filter(s => s.dir && s.dir !== s.note.path);
  }
  storyNotes(dir) {
    const re = new RegExp('^' + escapeRe(dir) + '/(' + Object.values(FOLDERS).join('|') + ')/');
    return [...this.notes.values()].filter(n => re.test(n.path) && !isPrivate(n));
  }
  /* Notes the player wrote outside any story: their own lore. */
  loreNotes() {
    const dirs = this.stories().map(s => s.dir + '/');
    return [...this.notes.values()].filter(n => !dirs.some(d => n.path.startsWith(d)) && !isPrivate(n) && n.body.trim());
  }
}
function isPrivate(n) { return String(n.fm.private).toLowerCase() === 'true'; }

/* ---------- remembering: which notes matter right now ---------- */
const TITLES = new Set(['captain', 'lord', 'lady', 'king', 'queen', 'prince', 'princess', 'brother', 'sister', 'father', 'mother', 'master', 'mistress', 'elder', 'baron', 'duke', 'count', 'the', 'old', 'young', 'great', 'sergeant', 'general', 'priest', 'wizard', 'doctor', 'house', 'order', 'guild']);
const STOP = new Set('about above after again against along also another around because been before behind being below between both came come could does doing down each even every from have here into just know like look made make many more most much must never only other over said same should some still such take tell than that their them then there these they thing this those through time toward under until upon want well were what when where which while will with would your youre back away hand hands eyes looks asks walk goes going'.split(' '));
function words(s) { return (String(s).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []).filter(w => !STOP.has(w)); }
function mentionNames(note) {
  const names = [note.name].concat(note.fm.aliases || []);
  if (note.fm.type === 'character') {
    for (const w of note.name.split(/\s+/)) if (w.length >= 4 && /^\p{Lu}/u.test(w) && !TITLES.has(w.toLowerCase())) names.push(w);
  }
  if (/^the /i.test(note.name)) names.push(note.name.slice(4));
  return names.filter(n => String(n).length >= 3);
}
function mentions(text, note) {
  return mentionNames(note).some(n => new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRe(String(n)) + '($|[^\\p{L}\\p{N}])', 'iu').test(text));
}
function linksIn(text) { return [...String(text).matchAll(/\[\[([^\]|#]+)/g)].map(m => m[1].split('/').pop().trim().toLowerCase()); }
function noteExcerpt(note) {
  const t = note.body.trim();
  if (t.length <= NOTE_MAX) return t;
  return t.slice(0, 700).trim() + '\n[...]\n' + t.slice(-(NOTE_MAX - 720)).trim();   // who they are + the latest events
}
/* sources: story notes and lore notes. focus: newest text (action, last passage). */
function recall(storyNotes, loreNotes, focus, place, budget) {
  budget = budget || NOTE_BUDGET;
  const all = storyNotes.map(n => ({ n, lore: false })).concat(loreNotes.map(n => ({ n, lore: true })));
  const df = new Map(), bags = new Map();
  for (const { n } of all) { const b = new Set(words(n.name + ' ' + n.body)); bags.set(n, b); for (const w of b) df.set(w, (df.get(w) || 0) + 1); }
  const fw = new Set(words(focus.action + ' ' + focus.recent)), scores = new Map();
  for (const { n } of all) {
    let s = 0;
    if (mentions(focus.action, n)) s += 12;
    if (mentions(focus.recent, n)) s += 8;
    if (place && n.name.toLowerCase() === place.toLowerCase()) s += 10;
    if (n.fm.type === 'quest' && /^(active|open)$/i.test(n.fm.status || '')) s += 5;
    let overlap = 0;
    for (const w of fw) if (bags.get(n).has(w)) overlap += Math.log(1 + all.length / df.get(w));
    s += Math.min(6, overlap * 0.6);
    scores.set(n, s);
  }
  // One step along [[links]] from the notes that clearly matter
  const byName = new Map(all.map(({ n }) => [n.name.toLowerCase(), n])), bump = new Map();
  for (const { n } of all) if (scores.get(n) >= 8) for (const l of linksIn(n.body)) { const t = byName.get(l); if (t && t !== n) bump.set(t, 4); }
  for (const [t, b] of bump) scores.set(t, scores.get(t) + b);
  const picked = []; let used = 0;
  for (const { n, lore } of all.sort((a, b) => scores.get(b.n) - scores.get(a.n))) {
    if (scores.get(n) < 2.5) break;
    const text = noteExcerpt(n);
    if (used + text.length > budget) continue;
    used += text.length; picked.push({ note: n, lore, text });
    if (picked.length >= 14) break;
  }
  return picked;
}
function notesBlock(picked) {
  return picked.map(p => '<note name="' + p.note.name.replace(/"/g, "'") + '" kind="' + (p.lore ? "player's own lore" : p.note.fm.type || 'note') + '"' +
    (p.note.fm.status ? ' status="' + String(p.note.fm.status).replace(/"/g, "'") + '"' : '') + '>\n' + p.text + '\n</note>').join('\n');
}

/* ---------- wikilinks ---------- */
function linkify(text, notes) {
  const done = new Set(), list = notes.slice().sort((a, b) => b.name.length - a.name.length);
  const parts = [{ t: text, raw: true }];
  for (const n of list) {
    if (n.name.length < 3 || done.has(n.name.toLowerCase())) continue;
    const re = new RegExp('(^|[^\\p{L}\\p{N}\\[])(' + escapeRe(n.name) + ')(?=$|[^\\p{L}\\p{N}\\]])', 'iu');
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i].raw) continue;
      const m = re.exec(parts[i].t);
      if (!m) continue;
      const at = m.index + m[1].length, t = parts[i].t;
      parts.splice(i, 1, { t: t.slice(0, at), raw: true }, { t: '[[' + n.name + (m[2] === n.name ? '' : '|' + m[2]) + ']]' }, { t: t.slice(at + m[2].length), raw: true });
      done.add(n.name.toLowerCase());
      break;
    }
  }
  return parts.map(p => p.t).join('');
}

/* ---------- requests to Claude ---------- */
const S = { type: 'string' }, I = { type: 'integer' }, B = { type: 'boolean' };
const obj = props => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const arr = items => ({ type: 'array', items });
const choiceSchema = obj({ text: S, stat: { type: 'string', enum: ['none'].concat(STATS) }, dc: I, talent: S });
const noteSchema = obj({ type: { type: 'string', enum: NOTE_TYPES }, name: S, summary: S, event: S, status: S });
const timeSchema = { type: 'string', enum: TIMES };

const QUESTION_SCHEMA = obj({ question: S, options: arr(S) });
const TURN_SCHEMA = obj({
  story: S,
  roll: obj({ needed: B, stat: { type: 'string', enum: STATS }, dc: I, talent: S, reason: S }),
  choices: arr(choiceSchema),
  place: S, time_of_day: timeSchema,
  hero: obj({ hp_change: I, gold_change: I, items_gained: arr(S), items_lost: arr(S), conditions_gained: arr(S), conditions_lost: arr(S), level_up: B }),
  notes: arr(noteSchema),
  recap: S, secrets: S, new_chapter: S, story_over: B
});
const FORGE_SCHEMA = obj({
  title: S, premise: S, tone: S, world_rules: arr(S),
  hero: obj({ name: S, look: S, background: S, stats: obj({ str: I, dex: I, con: I, int: I, wis: I, cha: I }), talents: arr(S), items: arr(S), gold: I }),
  notes: arr(obj({ type: { type: 'string', enum: NOTE_TYPES }, name: S, summary: S, status: S })),
  secrets: S, chapter_title: S, place: S, time_of_day: timeSchema, recap: S,
  story: S, choices: arr(choiceSchema)
});
const DIGEST_SCHEMA = obj({ digest: S });

const INTENSITY = {
  gentle: 'Gentle: cozy and hopeful. Danger is light, nobody dies on the page, no gore.',
  adventure: 'Adventure: real danger and loss, violence without lingering gore, like a PG-13 film.',
  dark: 'Dark: grim stakes, frightening scenes and hard choices. Violence can be stark but never gratuitous.'
};
const QUESTION_TOPICS = [
  null,
  'the place where the story opens: a specific corner of this world, and what daily life there is like',
  'what is going wrong, or about to: the trouble, threat or mystery hanging over this world',
  'who the hero is: their trade, people or origin, and what they are good at',
  'what the hero wants most, and the flaw, debt or fear that gets in the way'
];
const FIRST_QUESTION = {
  question: 'What kind of world do you want to walk into?',
  options: ['A drowned kingdom of tide-roads and bell towers', 'A frontier where the old gods still collect their debts', 'A city built on the back of something asleep', 'Deep forests, small villages, and magic nobody trusts']
};
const STYLE = 'Write in the second person, present tense, addressing the hero as "you". Use concrete, specific detail and distinct voices in dialogue. Vary how passages open and close. Avoid stock fantasy names and stock phrases. Plain paragraphs only: no markdown, no headings, no lists.';

function loreText(vault, focus) {
  const lore = vault.loreNotes();
  if (!lore.length) return '';
  let picked = recall([], lore, { action: focus, recent: '' }, '', 7000);
  if (picked.length < 4) {   // nothing obvious yet: offer the newest notes as inspiration
    const have = new Set(picked.map(p => p.note)); let used = picked.reduce((a, p) => a + p.text.length, 0);
    for (const n of lore.slice().sort((a, b) => b.mtime - a.mtime)) {
      const t = noteExcerpt(n);
      if (have.has(n) || used + t.length > 7000 || picked.length >= 8) continue;
      used += t.length; picked.push({ note: n, lore: true, text: t });
    }
  }
  return picked;
}
function answersText(answers) { return answers.map(a => 'Q: ' + a.q + '\nA: ' + a.a).join('\n\n'); }

function request(model, effort, maxTokens, system, messages, schema) {
  return { model, max_tokens: maxTokens, stream: true, system, messages, output_config: { effort, format: { type: 'json_schema', schema } } };
}
function questionRequest(model, answers, lorePicked) {
  const topic = QUESTION_TOPICS[answers.length];
  return request(model, 'low', 3000,
    'You are the storyteller of an interactive fantasy story, talking with the player to shape a setting made for them. Ask one short question at a time (under 25 words). Build it directly on what they already said, using details from their answers. Offer exactly 4 answer options, each under 14 words, vivid, and clearly different from one another, including one unexpected one. If the player has lore notes, treat them as true and draw on them.',
    [{ role: 'user', content: (lorePicked.length ? "The player's own lore notes:\n" + notesBlock(lorePicked) + '\n\n' : '') + answersText(answers) + '\n\nAsk the next question. It should settle ' + topic + '.' }],
    QUESTION_SCHEMA);
}
function forgeRequest(model, setup, lorePicked, takenTitles) {
  return request(model, 'medium', 16000,
    'You are the storyteller of an interactive fantasy story. From the player\'s answers, create a setting that is clearly built out of what they said, then open the story.\n\n' + STYLE + '\n\nTone: ' + INTENSITY[setup.intensity] + '\n\nFields:\n' +
    '- title: 2 to 5 words. premise: 2 to 4 sentences the player may read, with no spoilers. tone: one sentence. world_rules: 3 to 6 facts about how this world and its magic work.\n' +
    '- hero: give stats by assigning each of 15, 14, 13, 12, 10 and 8 once to fit who they are. Exactly 3 talents (short skill names such as "Tracking"). 2 to 5 starting items. gold 0 to 30.\n' +
    '- notes: 7 to 10 entries: at least 2 characters, 2 places, 1 faction and 1 quest (status "active"). Each summary is 1 to 3 sentences and holds only what the hero could know. Mention other entries by their exact names so they can be linked. Use status "" when it does not apply.\n' +
    '- secrets: your private plan in under 200 words: what is really going on, who is lying, and 3 turns the story might take.\n' +
    '- story: the opening passage, 150 to 250 words, ending at a moment where the hero must decide something. Do not decide for them.\n' +
    '- choices: 3 options, each under 14 words. ' + (!setup.dice ? 'Always stat "none", dc 0, talent "".\n' : 'If an option is risky, set stat and dc (8 easy, 12 moderate, 15 hard, 18 very hard) and set talent to one of the hero\'s talents if it would help. Otherwise stat "none", dc 0, talent "".\n') +
    '- place: the exact name of a place entry. recap: one sentence on what happened.\n' +
    'If the player has lore notes, treat them as true and build on them, but do not repeat them as new entries.',
    [{ role: 'user', content: (lorePicked.length ? "The player's own lore notes:\n" + notesBlock(lorePicked) + '\n\n' : '') + "The player's answers:\n\n" + answersText(setup.answers) +
      (setup.heroName ? '\n\nThe hero is named ' + setup.heroName + '.' : '\n\nChoose a fitting name for the hero.') +
      (takenTitles.length ? '\n\nTitles already used: ' + takenTitles.join('; ') + '.' : '') }],
    FORGE_SCHEMA);
}
const DICE_RULES = 'Dice: the app rolls, never you. When a <roll> is given, honour it exactly: a failure costs something and changes the situation, it is never "nothing happens". When the player types an action whose outcome is uncertain and matters, and no <roll> is given, set roll.needed to true with a stat, dc (8 easy, 12 moderate, 15 hard, 18 very hard), a talent of the hero\'s if it truly applies (else "") and a reason under 10 words; then the story passage only leads up to the moment of truth, in under 70 words, and choices is empty. Do not ask for rolls on safe or trivial actions. When no roll is needed: needed false, stat "str", dc 0, talent "", reason "".\n' +
  'choices: 3 options under 14 words each, different in approach. For a risky one set stat, dc and maybe talent; otherwise stat "none", dc 0, talent "".\n';
const NO_DICE_RULES = 'No dice: this story is played without rolls. Never mention dice, rolls, checks or difficulty numbers, and always resolve the action within the passage. Decide outcomes from what makes sense: the hero\'s strengths and weaknesses, their talents, preparation, the situation, and how clever or reckless the action is. Let them fail or pay a price when that is the honest result. Always set roll to needed false, stat "str", dc 0, talent "", reason "".\n' +
  'choices: 3 options under 14 words each, different in approach, always with stat "none", dc 0, talent "".\n';
function rulesText(state) {
  return 'You are the storyteller of an ongoing interactive fantasy story. The player controls the hero; you control everything else.\n\n' + STYLE + '\n\nTone: ' + INTENSITY[state.intensity] +
    '\n\nHow to run the story:\n' +
    '- Build on what the player does. Their choices change people, places and the plot for good. Let clever ideas work and bad ones have consequences.\n' +
    '- Never decide the hero\'s actions, words or feelings beyond what the player gave you. If the action is impossible in this world, show why in the story.\n' +
    '- The <memory> notes, the chronicle and the player\'s directions are the truth. Stay consistent with them. The player can edit these notes between turns, so if a note disagrees with an earlier passage, the note wins.\n' +
    '- Bring back earlier people, promises and debts. Move the threat forward even when the hero rests.\n' +
    '- story: usually 90 to 220 words. End where the hero has something to respond to.\n\n' +
    (state.dice ? DICE_RULES : NO_DICE_RULES) +
    'hero: only changes that happen in this passage. Use the exact item and condition names from the hero sheet when removing them. level_up true only at a real milestone, about every 12 to 18 turns.\n' +
    (state.death === 'final' ? 'If the hero reaches 0 HP they can die. Make it earned and clear, and set story_over true.\n' : 'If the hero reaches 0 HP they do not die: they are captured, robbed, rescued at a price or worse, and wake with hp_change of at least 1. story_over only when the tale reaches a true ending.\n') +
    'notes: people, places, factions, items, lore and quests that are new or changed in a lasting way in this passage; at most 4, often none. For a new one, summary is 1 to 2 sentences of what the hero knows. For a known one, use its exact name, leave summary "", and put what changed in event (one sentence). status is a word or two such as active, done, failed, dead, ally; "" if unchanged. Never put secrets in notes.\n' +
    'place: where the scene ends, using an existing place name when it is one. recap: one sentence on what happened, naming names. secrets: rewrite your private plan (under 200 words) only when it changes, else "". new_chapter: a short title only when this passage opens a new chapter (about every 10 to 15 turns), else "".';
}
function heroText(h) {
  return h.name + ', level ' + h.level + '. HP ' + h.hp + '/' + h.max_hp + '. Gold ' + h.gold + '. ' + STATS.map(s => s.toUpperCase() + ' ' + h.stats[s]).join(', ') +
    '. Talents: ' + (h.talents.join(', ') || 'none') + '. Carrying: ' + (h.items.join('; ') || 'nothing') + '. Conditions: ' + (h.conditions.join(', ') || 'none') + '.';
}
function playerText(t) {
  return (t.action ? '<action>' + t.action + '</action>' : '<action>(the hero follows through on what they were attempting)</action>') + (t.roll ? '\n<roll>' + rollText(t.roll) + '</roll>' : '');
}
/* First turn that is sent word for word. Moves in steps so earlier messages stay identical. */
function windowStart(count) { return Math.max(0, Math.floor((count - WINDOW_MIN) / WINDOW_STEP) * WINDOW_STEP); }

function chronicleLines(note) {
  if (!note) return [];
  return [...note.body.matchAll(/^- \((\d+)\) (.+)$/gm)].map(m => ({ n: Number(m[1]), text: m[2] }));
}
function turnRequest(model, state, vault, input) {
  const dir = state.dir, get = p => vault.notes.get(dir + '/' + p);
  const start = windowStart(state.count);
  const window = state.turns.filter(t => t.n >= start);
  const story = get('Story.md'), secrets = get('Storyteller secrets.md');
  const last = state.turns[state.turns.length - 1];
  const picked = recall(vault.storyNotes(dir), vault.loreNotes(), { action: input.action || '', recent: last.story + ' ' + (last.action || '') }, state.place);
  const older = chronicleLines(get('Chronicle.md')).filter(l => l.n > (state.digestThrough === undefined ? -1 : state.digestThrough) && l.n < start);
  const bible = '<setting>\n' + (story ? story.body.trim() : state.title) + '\n</setting>' +
    (state.digest || older.length ? '\n\n<chronicle>\n' + (state.digest ? state.digest + '\n' : '') + older.map(l => '- ' + l.text).join('\n') + '\n</chronicle>' : '');
  const messages = [];
  window.forEach((t, i) => {
    messages.push({ role: 'user', content: t.n === 0 ? 'Begin the story.' : playerText(t) });
    const block = { type: 'text', text: t.story };
    if (i === window.length - 1) block.cache_control = { type: 'ephemeral' };
    messages.push({ role: 'assistant', content: [block] });
  });
  const notes = notesBlock(picked);
  messages.push({ role: 'user', content:
    '<hero>' + heroText(state.hero) + '</hero>\n<scene>' + state.place + ', ' + state.time + '. Turn ' + state.count + '.</scene>\n' +
    '<private_plan>\n' + (secrets ? section(secrets.body, 'Plan') || secrets.body.trim() : 'none yet') + '\n</private_plan>\n' +
    '<memory>\n' + (notes || 'No notes needed.') + '\n</memory>\n' + playerText(input) });
  const req = request(model, 'low', 8000, [{ type: 'text', text: rulesText(state) }, { type: 'text', text: bible, cache_control: { type: 'ephemeral' } }], messages, TURN_SCHEMA);
  return { req, remembered: picked.map(p => p.note.path) };
}
function needsDigest(state, vault) {
  const start = windowStart(state.count), through = state.digestThrough === undefined ? -1 : state.digestThrough;
  const lines = chronicleLines(vault.notes.get(state.dir + '/Chronicle.md')).filter(l => l.n > through && l.n < start);
  return lines.length > DIGEST_AT ? lines : null;
}
function digestRequest(model, state, lines) {
  return request(model, 'low', 5000, 'Condense the record of an ongoing story into a digest of at most 500 words. Keep names, promises, debts, deaths, discoveries and anything unresolved. Plain sentences in order.',
    [{ role: 'user', content: (state.digest ? 'Digest so far:\n' + state.digest + '\n\n' : '') + 'Newer events:\n' + lines.map(l => '- ' + l.text).join('\n') }], DIGEST_SCHEMA);
}

/* ---------- reading a reply while it streams ---------- */
/* Pull the (possibly unfinished) string value of a top-level key out of partial JSON. */
function partialString(json, key) {
  const m = new RegExp('"' + key + '"\\s*:\\s*"').exec(json);
  if (!m) return '';
  let i = m.index + m[0].length, out = '';
  for (; i < json.length; i++) {
    const c = json[i];
    if (c === '"') break;
    if (c !== '\\') { out += c; continue; }
    const e = json[i + 1];
    if (e === undefined) break;
    if (e === 'u') {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16)); i += 5;
    } else { out += ({ n: '\n', t: '\t', r: '', b: '', f: '' })[e] ?? e; i++; }
  }
  return out;
}

/* ---------- creating and changing a story ---------- */
const uniqPush = (list, x) => { x = String(x).trim(); if (x && !list.some(y => y.toLowerCase() === x.toLowerCase())) list.push(x); };
const dropFrom = (list, x) => { const i = list.findIndex(y => y.toLowerCase() === String(x).trim().toLowerCase()); if (i >= 0) list.splice(i, 1); };
function cleanStats(s) {
  const want = [8, 10, 12, 13, 14, 15], got = STATS.map(k => Number(s && s[k])).slice().sort((a, b) => a - b);
  if (want.every((v, i) => v === got[i])) return Object.assign({}, s);
  const order = STATS.slice().sort((a, b) => (Number(s && s[b]) || 0) - (Number(s && s[a]) || 0)), out = {};
  order.forEach((k, i) => { out[k] = [15, 14, 13, 12, 10, 8][i]; });
  return out;
}
function heroProps(h) {
  return Object.assign({ level: h.level, hp: h.hp, max_hp: h.max_hp, gold: h.gold }, h.stats, { talents: h.talents, items: h.items, conditions: h.conditions });
}
/* The hero sheet lives in Hero.md; numbers and lists changed there in Obsidian count. */
function heroFromNote(state, note) {
  if (!note) return;
  const f = note.fm, h = state.hero, list = v => Array.isArray(v) ? v : (v ? [String(v)] : []);
  h.level = clampInt(f.level, 1, 20, h.level); h.max_hp = clampInt(f.max_hp, 1, 999, h.max_hp);
  h.hp = clampInt(f.hp, 0, h.max_hp, h.hp); h.gold = clampInt(f.gold, 0, 1e9, h.gold);
  for (const s of STATS) h.stats[s] = clampInt(f[s], 1, 30, h.stats[s]);
  for (const k of ['talents', 'items', 'conditions']) if (k in f) h[k] = list(f[k]);
}
function cleanChoices(list, dice) {
  return (list || []).slice(0, 4).map(c => ({ text: String(c.text || '').trim(), check: dice ? cleanCheck(c) : null })).filter(c => c.text);
}
/* Writes that belong to one turn, remembered so the turn can be taken back. */
class Changes {
  constructor(vault) { this.vault = vault; this.log = []; }
  async write(path, text) {
    const e = this.log.find(x => x.path === path);
    if (e) e.after = text; else this.log.push({ path, before: await this.vault.fresh(path), after: text });
    await this.vault.write(path, text);
  }
}
async function undoChanges(vault, log) {
  const kept = [];
  for (const e of log.slice().reverse()) {
    const now = await vault.fresh(e.path);
    if (now !== e.after) { if (now !== null) kept.push(e.path); continue; }   // edited since: leave it alone
    if (e.before === null) await vault.remove(e.path); else await vault.write(e.path, e.before);
  }
  return kept;
}
function newNote(type, name, summary, status, turn, links) {
  const props = { type, status: status || (type === 'quest' ? 'active' : 'known'), first_seen: turn };
  return setProps('\n' + linkify(String(summary || '').trim(), links.filter(n => n.name !== name)) + '\n\n## Events\n\n## My notes\n', props);
}
async function saveNotes(vault, changes, dir, list, turn) {
  const saved = [], names = list.map(n => ({ name: safeName(n.name) }));
  for (const n of list) {
    const name = safeName(n.name), known = vault.storyNotes(dir), links = known.concat(names);
    const old = known.find(k => k.name.toLowerCase() === name.toLowerCase()) ||
      known.find(k => k.name.toLowerCase().replace(/^the /, '') === name.toLowerCase().replace(/^the /, ''));
    const event = String(n.event || '').trim();
    if (old) {
      let text = await vault.fresh(old.path);
      if (text === null) continue;
      const before = text;
      if (event || n.summary) text = appendToSection(text, 'Events', '- (' + turn + ') ' + linkify((event || String(n.summary)).replace(/\s+/g, ' ').trim(), links.filter(k => k.name !== old.name)));
      if (n.status && n.status !== old.fm.status) text = setProps(text, { status: n.status });
      if (text !== before) { await changes.write(old.path, text); saved.push({ path: old.path, isNew: false }); }
    } else {
      if (!n.summary && !event) continue;
      const path = dir + '/' + FOLDERS[n.type] + '/' + name + '.md';
      if (await vault.fresh(path) !== null) continue;       // a private or unreadable note already has this name
      let text = newNote(n.type, name, n.summary || event, n.status, turn, links);
      if (n.summary && event) text = appendToSection(text, 'Events', '- (' + turn + ') ' + linkify(event.replace(/\s+/g, ' '), links.filter(k => k.name !== name)));
      await changes.write(path, text); saved.push({ path, isNew: true });
    }
  }
  return saved;
}
function chapterPath(state) { return state.dir + '/Chapters/Chapter ' + String(state.chapter).padStart(2, '0') + '.md'; }
function turnMarkdown(t, notes) {
  let s = '';
  if (t.action) s += '> **You:** ' + t.action.replace(/\n+/g, '\n> ') + '\n\n';
  if (t.roll) s += '> *' + rollText(t.roll) + '*\n\n';
  return s + linkify(t.story, notes) + '\n';
}
async function writeSave(vault, state) { await vault.write(state.dir + '/save.json', JSON.stringify(state)); }

async function createStory(vault, setup, out) {
  const taken = new Set([...vault.notes.keys(), ...vault.others].map(p => p.split('/')[0].toLowerCase()));
  const title = safeName(out.title); let dir = title, k = 2;
  while (taken.has(dir.toLowerCase())) dir = title + ' ' + k++;
  const stats = cleanStats(out.hero.stats), hp = 12 + mod(stats.con);
  const hero = { name: (setup.heroName || out.hero.name || 'The Wanderer').trim(), level: 1, hp, max_hp: hp, gold: clampInt(out.hero.gold, 0, 100, 5), stats,
    talents: out.hero.talents.slice(0, 3), items: out.hero.items.slice(0, 8), conditions: [] };
  const first = { n: 0, action: '', roll: null, story: out.story.trim(), choices: cleanChoices(out.choices, setup.dice), roll_request: null, remembered: [], saved: [] };
  const state = { version: 1, dir, title: out.title.trim(), intensity: setup.intensity, death: setup.death, dice: !!setup.dice, hero, place: out.place, time: out.time_of_day, chapter: 1, count: 1, turns: [first], over: false, pendingLevel: false, undo: null, updated: Date.now() };
  const ch = new Changes(vault);
  first.saved = await saveNotes(vault, ch, dir, out.notes.slice(0, 14), 0);
  const notes = vault.storyNotes(dir);
  await ch.write(dir + '/Hero.md', setProps('\n# ' + hero.name + '\n\n' + out.hero.look.trim() + '\n\n' + linkify(out.hero.background.trim(), notes) + '\n\n## My notes\n', Object.assign({ type: 'hero' }, heroProps(hero))));
  await ch.write(dir + '/Storyteller secrets.md', setProps('\n> [!warning]- Spoilers\n> This is the storyteller\'s private plan. Reading it will spoil the story.\n\n## Plan\n' + out.secrets.trim() + '\n', { type: 'secrets' }));
  await ch.write(dir + '/Chronicle.md', setProps('\n# Chronicle\n\n- (0) ' + linkify(out.recap.replace(/\s+/g, ' ').trim(), notes) + '\n', { type: 'chronicle' }));
  await ch.write(chapterPath(state), setProps('\n# ' + (out.chapter_title.trim() || 'Chapter 1') + '\n\n' + turnMarkdown(first, notes), { type: 'chapter', chapter: 1 }));
  await writeSave(vault, state);
  // Story.md goes last: a folder only counts as a story once everything else is in place
  await ch.write(dir + '/Story.md', setProps('\n# ' + out.title.trim() + '\n\n' + linkify(out.premise.trim(), notes) + '\n\n**Tone:** ' + out.tone.trim() + '\n\n**Hero:** [[' + dir + '/Hero|' + hero.name + ']]\n\n## How this world works\n' +
    out.world_rules.map(r => '- ' + linkify(r, notes)).join('\n') + '\n\n## What you asked for\n' + setup.answers.map(a => '- ' + a.a.replace(/\s+/g, ' ')).join('\n') +
    '\n\n## My directions\n', { type: 'story', created: new Date().toISOString().slice(0, 10) }));
  return state;
}

/* Apply Claude's reply. Returns the new state; the old one is untouched. */
async function applyTurn(vault, oldState, input, out, remembered) {
  const before = JSON.parse(JSON.stringify(oldState)); before.undo = null;
  const st = JSON.parse(JSON.stringify(before)), h = st.hero, d = out.hero, n = st.count;
  const need = st.dice && out.roll && out.roll.needed ? cleanCheck(out.roll) : null;
  const t = { n, action: input.action || '', roll: input.roll || null, story: String(out.story).trim(), choices: need ? [] : cleanChoices(out.choices, st.dice),
    roll_request: need ? Object.assign(need, { reason: String(out.roll.reason || '').trim() }) : null, remembered: remembered || [], saved: [], changes: [] };
  const hp0 = h.hp, gold0 = h.gold;
  h.hp = Math.min(h.max_hp, Math.max(0, h.hp + clampInt(d.hp_change, -999, 999, 0)));
  h.gold = Math.max(0, h.gold + clampInt(d.gold_change, -1e6, 1e6, 0));
  if (h.hp !== hp0) t.changes.push((h.hp > hp0 ? '+' : '\u2212') + Math.abs(h.hp - hp0) + ' HP');
  if (h.gold !== gold0) t.changes.push((h.gold > gold0 ? '+' : '\u2212') + Math.abs(h.gold - gold0) + ' gold');
  for (const x of d.items_lost) { const c = h.items.length; dropFrom(h.items, x); if (h.items.length < c) t.changes.push('Lost ' + x); }
  for (const x of d.items_gained) { const c = h.items.length; uniqPush(h.items, x); if (h.items.length > c) t.changes.push('Gained ' + x); }
  for (const x of d.conditions_lost) { const c = h.conditions.length; dropFrom(h.conditions, x); if (h.conditions.length < c) t.changes.push('No longer ' + x); }
  for (const x of d.conditions_gained) { const c = h.conditions.length; uniqPush(h.conditions, x); if (h.conditions.length > c) t.changes.push('Condition: ' + x); }
  if (d.level_up && h.level < 20) st.pendingLevel = true;
  st.place = String(out.place || '').trim() || st.place;
  st.time = TIMES.includes(out.time_of_day) ? out.time_of_day : st.time;
  st.over = !!out.story_over;
  if (st.over) { t.choices = []; t.roll_request = null; }

  const ch = new Changes(vault), dir = st.dir;
  t.saved = await saveNotes(vault, ch, dir, out.notes.slice(0, 6), n);
  const notes = vault.storyNotes(dir);
  const heroText0 = await vault.fresh(dir + '/Hero.md');
  if (heroText0 !== null) {
    const next = setProps(heroText0, heroProps(h));
    if (next !== heroText0) await ch.write(dir + '/Hero.md', next);
  }
  const recap = String(out.recap || '').replace(/\s+/g, ' ').trim();
  if (recap) {
    const c = await vault.fresh(dir + '/Chronicle.md');
    await ch.write(dir + '/Chronicle.md', (c === null ? setProps('\n# Chronicle\n', { type: 'chronicle' }) : c).replace(/\s*$/, '\n') + (c === null ? '\n' : '') + '- (' + n + ') ' + linkify(recap, notes) + '\n');
  }
  if (String(out.secrets || '').trim()) {
    const p = dir + '/Storyteller secrets.md', s = await vault.fresh(p);
    const headPart = s && s.includes('## Plan') ? s.slice(0, s.indexOf('## Plan')) : setProps('\n', { type: 'secrets' });
    await ch.write(p, headPart + '## Plan\n' + out.secrets.trim() + '\n');
  }
  const newCh = String(out.new_chapter || '').trim();
  if (newCh) { st.chapter++; t.chapter = newCh; }
  const cp = chapterPath(st), cur = await vault.fresh(cp);
  await ch.write(cp, (cur === null ? setProps('\n# ' + (newCh || 'Chapter ' + st.chapter) + '\n', { type: 'chapter', chapter: st.chapter }) : cur).replace(/\s*$/, '\n\n') + turnMarkdown(t, notes));

  st.turns.push(t); st.count = n + 1;
  if (st.turns.length > KEEP_TURNS) st.turns = st.turns.slice(-KEEP_TURNS);
  st.updated = Date.now();
  st.undo = { state: before, files: ch.log };
  await writeSave(vault, st);
  return st;
}
async function takeBack(vault, state) {
  if (!state.undo) return { state, kept: [] };
  const kept = await undoChanges(vault, state.undo.files), st = state.undo.state;
  await writeSave(vault, st);
  return { state: st, kept };
}
async function levelUp(vault, state, stat) {
  const st = JSON.parse(JSON.stringify(state)), h = st.hero;
  h.level++; h.stats[stat] = Math.min(20, h.stats[stat] + 1);
  const gain = Math.max(1, 6 + mod(h.stats.con)); h.max_hp += gain; h.hp = Math.min(h.max_hp, h.hp + gain);
  st.pendingLevel = false; st.undo = null;                 // a level is a commitment
  const p = st.dir + '/Hero.md', t = await vault.fresh(p);
  if (t !== null) await vault.write(p, setProps(t, heroProps(h)));
  await writeSave(vault, st);
  return st;
}
/* Dice on or off for one story. Kept when a turn is taken back. */
async function setDice(vault, state, on) {
  const st = JSON.parse(JSON.stringify(state)); st.dice = !!on;
  if (st.undo) st.undo.state.dice = st.dice;
  await writeSave(vault, st);
  return st;
}
async function loadStory(vault, dir) {
  const text = await vault.fresh(dir + '/save.json');
  if (text === null) throw new Error('save.json is missing from "' + dir + '", so this story can\'t be continued.');
  let st; try { st = JSON.parse(text); } catch (e) { throw new Error('save.json in "' + dir + '" is damaged and can\'t be read.'); }
  st.dir = dir;                                            // the folder may have been renamed
  heroFromNote(st, vault.notes.get(dir + '/Hero.md'));
  return st;
}

/* Dollars per million tokens, for the running estimate only. */
const MODELS = {
  'claude-haiku-5-5': { name: 'Haiku 5.5', about: 'Fastest and cheapest', in: 0.10, out: 0.50, read: 0.01, write: 0.125 },
  'claude-sonnet-5-6': { name: 'Sonnet 5.6', about: 'Better prose, moderate cost', in: 2, out: 10, read: 0.10, write: 2.5 },
  'claude-opus-5-6': { name: 'Opus 5.6', about: 'Richest stories, highest cost', in: 4, out: 20, read: 0.20, write: 5 }
};
function cost(model, u) {
  const p = MODELS[model]; if (!p || !u) return 0;
  return ((u.input_tokens || 0) * p.in + (u.output_tokens || 0) * p.out + (u.cache_read_input_tokens || 0) * p.read + (u.cache_creation_input_tokens || 0) * p.write) / 1e6;
}

const api = { STATS, STAT_NAMES, TIMES, FOLDERS, MODELS, FIRST_QUESTION, QUESTION_TOPICS, mod, proficiency, rollDie, checkBonus, makeRoll, rollText, cleanCheck, parseNote, setProps, appendToSection, section, safeName,
  Vault, recall, linkify, loreText, questionRequest, forgeRequest, turnRequest, needsDigest, digestRequest, windowStart, partialString, createStory, applyTurn, takeBack, levelUp, setDice, loadStory, writeSave, heroFromNote, cost };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
