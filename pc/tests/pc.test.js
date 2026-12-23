const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { VaultFiles, tooBroad } = require('../vault'), { ClaudeClient } = require('../claude'), { parseVersion, swapScript } = require('../updater');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vb-'));
test('vault: list, read, write, remove, hidden folders skipped', async () => {
  const d = tmp(), v = new VaultFiles(d); fs.mkdirSync(d + '/.obsidian'); fs.writeFileSync(d + '/.obsidian/app.json', '{}');
  await v.write('A Story/Places/Old Mill.md', 'h\u00e9llo'); assert.equal(await v.read('A Story/Places/Old Mill.md'), 'h\u00e9llo');
  assert.deepEqual((await v.list()).map(f => f.path), ['A Story/Places/Old Mill.md']); assert.equal(await v.read('nope.md'), null);
  await v.remove('A Story/Places/Old Mill.md'); await v.remove('gone.md'); assert.equal((await v.list()).length, 0);
});
test('vault: nothing outside the folder', async () => {
  const d = tmp(), out = tmp(), v = new VaultFiles(d); fs.writeFileSync(out + '/secret.md', 'x'); fs.symlinkSync(out, d + '/link');
  for (const p of ['../x.md', 'a/../../x.md', '/etc/passwd', 'C:/x.md', 'a\\..\\x.md', '.obsidian/app.json', '']) await assert.rejects(v.read(p), /Bad file name/, p);
  await assert.rejects(v.read('link/secret.md'), /Outside/); await assert.rejects(v.write('link/new/x.md', '1'), /Outside/); assert.deepEqual(await v.list(), []);
  await assert.rejects(new VaultFiles(d + '/missing').list(), /can't be found/);
  assert.ok(tooBroad('/', [])); assert.ok(tooBroad(d, [d])); assert.ok(!tooBroad(d, [path.dirname(d)]));
});
function serve(handler) { return new Promise(r => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r({ s, url: 'http://127.0.0.1:' + s.address().port })); }); }
async function ask(url, during) { const got = []; const c = new ClaudeClient(fetch, url); const p = c.send('1', 'KEY', '{"a":1}', (t, v) => { got.push([t, v]); during && during(c, t); }); await p; return got; }
const ev = o => 'event: ' + o.type + '\ndata: ' + JSON.stringify(o) + '\n\n';
test('claude: streams text split anywhere, merges usage', async () => {
  const all = Buffer.from(ev({ type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 1 } } }) + ev({ type: 'ping' }) + ev({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'no' } }) +
    ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Dr\u00f6mm \u{1F409}' } }) + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }) + ev({ type: 'message_stop' }));
  let head; const { s, url } = await serve(async (q, r) => { head = q.headers; r.writeHead(200); for (let i = 0; i < all.length; i += 37) { r.write(all.subarray(i, i + 37)); await new Promise(x => setTimeout(x, 1)); } r.end(); });
  const got = await ask(url); s.close();
  assert.deepEqual(got, [['delta', 'Dr\u00f6mm \u{1F409}'], ['done', { stop: 'end_turn', usage: { input_tokens: 5, output_tokens: 9 } }]]); assert.equal(head['x-api-key'], 'KEY'); assert.equal(head['anthropic-version'], '2026-10-21');
});
test('claude: errors, busy, cut off and stop', async () => {
  const cases = [[(q, r) => { r.writeHead(401); r.end('{"error":{"message":"bad key"}}'); }, { status: 401, message: 'bad key' }], [(q, r) => r.end(ev({ type: 'error', error: { type: 'overloaded_error', message: 'x' } })), { status: 529, message: 'x' }], [(q, r) => r.end(ev({ type: 'ping' })), /cut off/]];
  for (const [h, want] of cases) { const { s, url } = await serve(h), got = await ask(url); s.close(); assert.equal(got.length, 1); if (want instanceof RegExp) assert.match(got[0][1].message, want); else assert.deepEqual(got[0][1], want); }
  const { s, url } = await serve((q, r) => r.write(ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } })));
  const got = await ask(url, (c, t) => t === 'delta' && c.cancel('1')); s.closeAllConnections(); s.close(); assert.deepEqual(got[1], ['aierror', { status: -1, message: 'Stopped.' }]);
});
test('updater: version file and swap script', () => {
  assert.equal(parseVersion('103 ' + 'a'.repeat(64) + '\n').build, 103); assert.throws(() => parseVersion('<html>')); assert.match(swapScript('C:\\A B\\V.exe'), /move \/y "C:\\A B\\V\.exe\.download" "C:\\A B\\V\.exe"/);
});
