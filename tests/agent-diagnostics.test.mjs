import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentService, createAgentHandlers, DEFAULT_SETTINGS } from '../src/modules/agent/core.ts';
import { createAgentDiagnostics } from '../src/modules/agent/diagnostics.ts';

const ID = '12345678-1234-4234-8234-123456789abc';
const OTHER = 'abcdefab-1234-4234-8234-123456789abc';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const secret = 'SENSITIVE_SENTINEL';
function fixture(options = {}) {
  const events = []; let time = 0;
  const counts = { auth: 0, settings: 0, knowledge: 0, identity: 0, tools: 0, writes: 0 };
  const diagnostics = createAgentDiagnostics({ log: options.log ?? (line => events.push(JSON.parse(line))), now: () => time });
  const repo = {
    async getSettings() { counts.settings++; time += 7; if (options.fail) throw Error(secret); return { ...DEFAULT_SETTINGS, enabled: true }; },
    async approvedKnowledge() { counts.knowledge++; return []; },
    async publishedIdentity() { counts.identity++; return null; },
    async searchPublicPosts() { counts.tools++; time += 11; return [{ id: secret, title: secret, slug: secret, excerpt: secret }]; },
    async saveSettings() { counts.writes++; }, async createKnowledge() { counts.writes++; }, async mutateKnowledge() { counts.writes++; },
  };
  const service = new AgentService(async () => { counts.auth++; if (options.wait) await options.wait(); return options.denied ? null : { id: secret, name: secret, role: 'ADMIN' }; }, repo);
  return { events, counts, handlers: createAgentHandlers(service, diagnostics) };
}
function request(id = ID, body, origin = 'https://koru.test') {
  return new Request('https://koru.test/api/agent/' + secret, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Request-ID': id, cookie: secret, origin, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body }) });
}
const tool = JSON.stringify({ name: 'search_public_posts', arguments: { query: secret, limit: 1 } });
function schema(events) {
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ['elapsed_ms', 'event', 'outcome', 'request_id', 'stage', 'status']);
    assert.match(event.request_id, uuid);
    assert.ok(['agent.span.start', 'agent.span.finish'].includes(event.event));
    assert.ok(['bootstrap', 'tools', 'authentication', 'settings', 'approved_knowledge', 'published_identity', 'tool_execution'].includes(event.stage));
    assert.ok(['started', 'ok', 'error'].includes(event.outcome));
    assert.ok(Number.isFinite(event.elapsed_ms) && event.elapsed_ms >= 0);
    assert.ok(event.status === null || Number.isInteger(event.status));
  }
  assert.ok(!JSON.stringify(events).includes(secret));
}
function event(stage, eventName, elapsed_ms, outcome, status = null, request_id = ID) {
  return { event: eventName, stage, request_id, elapsed_ms, outcome, status };
}
test('bootstrap exact bounded spans, monotonic timing, response/cache contract and no writes', async () => {
  const f = fixture(); const res = await f.handlers.GET(request());
  assert.equal(res.status, 200); assert.equal(res.headers.get('x-request-id'), ID);
  assert.equal(res.headers.get('cache-control'), 'no-store'); assert.equal(res.headers.get('vary'), 'Cookie, Origin');
  assert.deepEqual(await res.json(), { actor: { id: secret, name: secret }, settings: { ...DEFAULT_SETTINGS, enabled: true }, knowledge: [] });
  assert.deepEqual(f.events, [event('bootstrap', 'agent.span.start', 0, 'started'), ...['authentication', 'settings', 'approved_knowledge', 'published_identity'].flatMap(stage => [event(stage, 'agent.span.start', 0, 'started'), event(stage, 'agent.span.finish', stage === 'settings' ? 7 : 0, 'ok')]), event('bootstrap', 'agent.span.finish', 7, 'ok', 200)]);
  assert.deepEqual(f.counts, { auth: 1, settings: 1, knowledge: 1, identity: 1, tools: 0, writes: 0 }); schema(f.events);
});
test('tool success preserves output and executes once without logging arguments or results', async () => {
  const f = fixture(); const res = await f.handlers.POST(request(ID, tool));
  assert.equal(res.status, 200); assert.equal(res.headers.get('x-request-id'), ID);
  assert.deepEqual(await res.json(), { status: 'ok', items: [{ id: secret, title: secret, slug: secret, excerpt: secret }] });
  assert.deepEqual(f.events.filter(e => e.stage === 'tool_execution'), [event('tool_execution', 'agent.span.start', 0, 'started'), event('tool_execution', 'agent.span.finish', 11, 'ok')]);
  assert.deepEqual(f.counts, { auth: 1, settings: 1, knowledge: 0, identity: 0, tools: 1, writes: 0 }); schema(f.events);
});
test('denial, internal error and invalid origin preserve exact safe errors with no downstream calls/retries', async () => {
  for (const [options, body, origin, status, message, counts] of [
    [{ denied: true }, undefined, undefined, 401, 'No autenticado', [1, 0]],
    [{ fail: true }, undefined, undefined, 500, 'Error interno', [1, 1]],
    [{}, tool, 'https://evil.test', 403, 'Origen inválido', [0, 0]],
    [{}, JSON.stringify({ name: secret, arguments: {} }), undefined, 400, 'Solicitud inválida', [1, 0]],
  ]) {
    const f = fixture(options); const req = request(ID, body, origin); const res = body === undefined ? await f.handlers.GET(req) : await f.handlers.POST(req);
    assert.equal(res.status, status); assert.deepEqual(await res.json(), { error: message });
    assert.equal(res.headers.get('x-request-id'), ID); assert.equal(res.headers.get('cache-control'), 'no-store'); assert.equal(res.headers.get('vary'), 'Cookie, Origin');
    assert.deepEqual(f.counts, { auth: counts[0], settings: counts[1], knowledge: 0, identity: 0, tools: 0, writes: 0 });
    assert.equal(f.events.at(-1).status, status); assert.equal(f.events.at(-1).outcome, 'error');
    if (options.fail || options.denied) assert.equal(f.events.at(-2).outcome, 'error'); schema(f.events);
  }
});
test('invalid correlation is replaced, absent Request stays compatible, logger failures are isolated', async () => {
  for (const id of [secret, ID + '-extra', '{' + ID + '}', '']) {
    const f = fixture(); const res = await f.handlers.GET(request(id)); const actual = res.headers.get('x-request-id');
    assert.match(actual, uuid); assert.notEqual(actual, id); assert.ok(f.events.every(e => e.request_id === actual)); schema(f.events);
  }
  const f = fixture({ log() { throw Error(secret); } });
  assert.equal((await f.handlers.GET()).status, 200); assert.equal((await f.handlers.POST(request(ID, tool))).status, 200); assert.equal(f.counts.writes, 0);
});
test('overlapping requests have independent IDs and emit start before a hung authentication finishes', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  let calls = 0; const f = fixture({ wait: () => ++calls === 1 ? gate : Promise.resolve() });
  const first = f.handlers.GET(request(ID));
  assert.deepEqual(f.events.map(e => e.stage), ['bootstrap', 'authentication']);
  const second = await f.handlers.GET(request(OTHER)); assert.equal(second.headers.get('x-request-id'), OTHER);
  assert.ok(f.events.filter(e => e.request_id === ID).every(e => e.event === 'agent.span.start'));
  release(); assert.equal((await first).headers.get('x-request-id'), ID);
  for (const id of [ID, OTHER]) assert.equal(f.events.filter(e => e.request_id === id).length, 10);
  schema(f.events); assert.equal(f.counts.writes, 0);
});
