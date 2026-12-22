import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentService, AgentError, createAgentHandlers, DEFAULT_SETTINGS } from '../src/modules/agent/core.ts';

function fixture() {
  let actor = { id: 'admin', name: 'Ana', role: 'ADMIN', accessRoleId: null, accessRoleActive: null };
  let settings = { ...DEFAULT_SETTINGS, enabled: true };
  const documents = new Map(); const history = new Map(); let reads = 0; let searches = 0;
  const repo = {
    async getSettings() { reads++; return { ...settings }; },
    async saveSettings(next, version) { if (settings.version !== version) throw new AgentError(409, 'Conflicto de versión'); settings = { ...next, version: version + 1 }; return settings; },
    async approvedKnowledge() { return [...documents.values()].filter(d => d.approvedRevision !== null).map(d => ({ id: d.id, ...history.get(d.id).find(r => r.revision === d.approvedRevision) })); },
    async searchPublicPosts(query, limit) { searches++; return [{ id: 'p', title: query, slug: 'publico', excerpt: 'Visible' }].slice(0, limit); },
    async createKnowledge(title, content) { const d = { id: 'k', version: 1, latestRevision: 1, approvedRevision: null, title, content }; documents.set('k', d); history.set('k', [{ revision: 1, title, content }]); return { ...d }; },
    async mutateKnowledge(id, mutate) { const old = documents.get(id); if (!old) throw new AgentError(404, 'Conocimiento no encontrado'); const next = mutate({ ...old }); if (next.latestRevision > old.latestRevision) history.get(id).push({ revision: next.latestRevision, title: next.title, content: next.content }); documents.set(id, { ...next }); return { ...next }; },
  };
  const service = new AgentService(async () => actor, repo);
  return { service, handlers: createAgentHandlers(service), actor: value => actor = value, settings: value => settings = { ...settings, ...value }, counts: () => ({ reads, searches }), state: () => JSON.stringify({ settings, documents: [...documents], history: [...history] }) };
}
const request = (body, origin = 'https://koru.test') => new Request('https://koru.test/api/agent/tools', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body });
async function response(res, status, body) { assert.equal(res.status, status); assert.deepEqual(await res.json(), body); assert.equal(res.headers.get('cache-control'), 'no-store'); }

test('bootstrap exact projection, integer versions and fresh authorization/settings', async () => {
  const f = fixture();
  await response(await f.handlers.GET(), 200, { actor: { id: 'admin', name: 'Ana' }, settings: { ...DEFAULT_SETTINGS, enabled: true }, knowledge: [] });
  f.actor(null);
  await response(await f.handlers.GET(), 401, { error: 'No autenticado' });
  assert.equal(f.counts().reads, 1);
});

test('existing admin roles only, inactive assigned access role denied; writes independently authorize', async () => {
  for (const role of ['ADMIN', 'ADMIN_OPERATOR', 'ADMIN_TEACHER', 'SUPERADMIN']) {
    const f = fixture(); f.actor({ id: 'a', name: 'A', role, accessRoleId: null });
    assert.equal((await f.handlers.GET()).status, 200);
  }
  for (const actor of [null, { role: 'PARENT' }, { role: 'TEACHER' }, { role: 'SUPERADMIN', accessRoleId: 'r', accessRoleActive: false }]) {
    const f = fixture(); f.actor(actor); const before = f.state();
    await response(await f.handlers.POST(request('{"name":"search_public_posts","arguments":{"query":"hola","limit":2}}')), actor ? 403 : 401, { error: actor ? 'Acceso denegado' : 'No autenticado' });
    for (const op of [() => f.service.saveSettings({ enabled: true, model: 'gpt-4.1-mini', instructions: '', version: 0 }), () => f.service.createKnowledge('t', 'c'), () => f.service.editKnowledge('k', 1, 't', 'c'), () => f.service.approveKnowledge('k', 1, 1), () => f.service.revokeKnowledge('k', 1)]) await assert.rejects(op, AgentError);
    assert.equal(f.state(), before); assert.deepEqual(f.counts(), { reads: 0, searches: 0 });
  }
});

test('strict tools success and disabled makes no post/knowledge query', async () => {
  const f = fixture();
  await response(await f.handlers.POST(request('{"name":"search_public_posts","arguments":{"query":"hola","limit":1}}')), 200, { status: 'ok', items: [{ id: 'p', title: 'hola', slug: 'publico', excerpt: 'Visible' }] });
  f.settings({ enabled: false });
  await response(await f.handlers.POST(request('{"name":"search_public_posts","arguments":{"query":"hola","limit":1}}')), 403, { error: 'Agente deshabilitado' });
  await response(await f.handlers.GET(), 200, { actor: { id: 'admin', name: 'Ana' }, settings: { ...DEFAULT_SETTINGS, enabled: false }, knowledge: [] });
  assert.equal(f.counts().searches, 1);
});

test('reject duplicate/unknown keys, malformed JSON, invalid limits, oversized bodies and cross-origin unchanged', async () => {
  const cases = [
    '{}', '{', '{"name":"search_public_posts","name":"search_public_posts","arguments":{"query":"a","limit":1}}',
    '{"name":"search_public_posts","arguments":{"query":"a","qu\\u0065ry":"b","limit":1}}',
    ...[{ name: 'sql', arguments: { query: 'a', limit: 1 } }, { name: 'search_public_posts', actor: 'a', arguments: { query: 'a', limit: 1 } }, ...[0, 11, 1.5, '1', null].map(limit => ({ name: 'search_public_posts', arguments: { query: 'a', limit } })), { name: 'search_public_posts', arguments: { query: '', limit: 1 } }, { name: 'search_public_posts', arguments: { query: 'a'.repeat(201), limit: 1 } }, { name: 'search_public_posts', arguments: { query: 'a', limit: 1, url: 'x' } }].map(JSON.stringify),
    ' '.repeat(4097),
  ];
  for (const body of cases) { const f = fixture(); const before = f.state(); const res = await f.handlers.POST(request(body)); await response(res, body.length > 4096 ? 413 : 400, { error: body.length > 4096 ? 'Solicitud demasiado grande' : 'Solicitud inválida' }); assert.equal(f.state(), before); assert.equal(f.counts().searches, 0); }
  for (const origin of ['', 'https://evil.test']) { const f = fixture(); await response(await f.handlers.POST(request('{}', origin)), 403, { error: 'Origen inválido' }); assert.deepEqual(f.counts(), { reads: 0, searches: 0 }); }
});

test('settings allowlist, bounds and optimistic concurrency leave rejected state unchanged', async () => {
  const f = fixture();
  const updated = await f.service.saveSettings({ enabled: true, model: 'gpt-4.1', instructions: 'Reglas', version: 0 });
  assert.equal(updated.version, 1);
  for (const change of [{ model: 'other' }, { instructions: 'x'.repeat(8001) }, { enabled: 'true' }, { version: 0 }]) { const before = f.state(); await assert.rejects(() => f.service.saveSettings({ ...updated, ...change }), AgentError); assert.equal(f.state(), before); }
});

test('knowledge immutable revisions, draft isolation, exact approval, idempotency, conflict and revoke', async () => {
  const f = fixture();
  let d = await f.service.createKnowledge('Regla', 'Inicial');
  assert.deepEqual((await f.service.bootstrap()).knowledge, []);
  d = await f.service.approveKnowledge(d.id, d.version, 1);
  assert.deepEqual((await f.service.bootstrap()).knowledge, [{ id: 'k', revision: 1, title: 'Regla', content: 'Inicial' }]);
  const approvedState = f.state();
  await f.service.approveKnowledge(d.id, 1, 1); assert.equal(f.state(), approvedState);
  d = await f.service.editKnowledge(d.id, d.version, 'Regla nueva', 'Borrador');
  assert.equal((await f.service.bootstrap()).knowledge[0].content, 'Inicial');
  for (const op of [() => f.service.editKnowledge(d.id, 1, 'x', 'x'), () => f.service.approveKnowledge(d.id, d.version, 1), () => f.service.approveKnowledge(d.id, 1, 2), () => f.service.createKnowledge('x'.repeat(201), 'x'), () => f.service.editKnowledge(d.id, d.version, 'x', 'x'.repeat(4001))]) { const before = f.state(); await assert.rejects(op, AgentError); assert.equal(f.state(), before); }
  d = await f.service.approveKnowledge(d.id, d.version, 2);
  assert.equal((await f.service.bootstrap()).knowledge[0].revision, 2);
  await f.service.revokeKnowledge(d.id, d.version);
  assert.deepEqual((await f.service.bootstrap()).knowledge, []);
});

test('named inclusive limits remain usable and ordinary JSON whitespace/key ordering is preserved', async () => {
  const f = fixture();
  await response(await f.handlers.POST(request(' { "arguments" : { "limit": 10, "query": "' + 'q'.repeat(200) + '" }, "name" : "search_public_posts" } ')), 200, { status: 'ok', items: [{ id: 'p', title: 'q'.repeat(200), slug: 'publico', excerpt: 'Visible' }] });
  const updated = await f.service.saveSettings({ enabled: true, model: 'gpt-4.1-mini', instructions: 'x'.repeat(8000), version: 0 }); assert.equal(updated.instructions.length, 8000);
  const d = await f.service.createKnowledge('t'.repeat(200), 'c'.repeat(4000));
  await f.service.approveKnowledge(d.id, d.version, 1);
  const knowledge = (await f.service.bootstrap()).knowledge;
  assert.deepEqual(knowledge, [{ id: 'k', revision: 1, title: 't'.repeat(200), content: 'c'.repeat(4000) }]);
});

test('sanitized internal errors', async () => {
  const service = new AgentService(async () => { throw Error('private database details'); }, {});
  await response(await createAgentHandlers(service).GET(), 500, { error: 'Error interno' });
});
