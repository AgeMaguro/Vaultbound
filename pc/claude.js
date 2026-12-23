// Sends a request to the Claude API and passes the reply on as it streams in.
// send(type, value): "delta" text, then "done" {stop, usage}, or "aierror" {status, message}.
const API = 'https://api.anthropic.com/v1/messages';
const QUIET = 120000;                           // give up after this long without a sound

class ClaudeClient {
  constructor(fetchFn, url) { this.fetch = fetchFn; this.url = url || API; this.open = new Map(); }
  cancel(id) { const c = this.open.get(id); if (c) { c.stopped = true; c.abort.abort(); } }
  cancelAll() { for (const id of this.open.keys()) this.cancel(id); }

  async send(id, key, body, send) {
    const call = { abort: new AbortController(), stopped: false, quiet: false }; this.open.set(id, call);
    let timer; const alive = () => { clearTimeout(timer); timer = setTimeout(() => { call.quiet = true; call.abort.abort(); }, QUIET); };
    alive();
    try {
      const res = await this.fetch(this.url, { method: 'POST', body, signal: call.abort.signal,
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2026-10-21', 'x-api-key': key } });
      if (res.status !== 200) {
        let message = ''; try { message = JSON.parse(await res.text()).error.message || ''; } catch (e) { /* not JSON */ }
        return send('aierror', { status: res.status, message });
      }
      const usage = {}, dec = new TextDecoder(), reader = res.body.getReader(); let stop = null, rest = '';
      const line = l => {
        if (!l.startsWith('data:')) return false;
        const ev = JSON.parse(l.slice(5));
        const add = u => { for (const [k, v] of Object.entries(u || {})) if (typeof v === 'number') usage[k] = v; };
        if (ev.type === 'message_start') add(ev.message.usage);
        else if (ev.type === 'content_block_delta') { if (ev.delta.type === 'text_delta') send('delta', ev.delta.text); }
        else if (ev.type === 'message_delta') { if (ev.delta.stop_reason) stop = ev.delta.stop_reason; add(ev.usage); }
        else if (ev.type === 'error') { const e = ev.error || {}; send('aierror', { status: e.type === 'overloaded_error' ? 529 : 500, message: e.message || '' }); return true; }
        return false;
      };
      for (;;) {
        const { done, value } = await reader.read(); alive();
        rest += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
        const lines = rest.split(/\r?\n/); rest = lines.pop();
        for (const l of lines) if (line(l)) { reader.cancel().catch(() => {}); return; }
        if (done) break;
      }
      if (!stop) throw new Error('the reply was cut off');
      send('done', { stop, usage });
    } catch (e) {
      if (call.stopped) send('aierror', { status: -1, message: 'Stopped.' });
      else if (call.quiet) send('aierror', { status: 0, message: 'Claude took too long to answer.' });
      else if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(String(e.message) + String(e.cause && e.cause.code))) send('aierror', { status: 0, message: 'No internet connection.' });
      else send('aierror', { status: 0, message: 'The connection was lost (' + e.message + ').' });
    } finally { clearTimeout(timer); this.open.delete(id); }
  }
}
module.exports = { ClaudeClient };
