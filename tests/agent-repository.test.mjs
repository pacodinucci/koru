import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRepository } from '../src/modules/agent/repository.ts';
import { createActualAgentIdentity } from '../src/modules/agent/identity.ts';
import { AgentError, AgentService, DEFAULT_SETTINGS, createAgentHandlers } from '../src/modules/agent/core.ts';

test('public search database boundary excludes private, draft and future posts and selects only wire fields', async () => {
  let captured;
  const repo = createAgentRepository({ blogPost: { async findMany(options) { captured = options; return [{ id: 'p', title: 'Público', slug: 'p', excerpt: '<b>Hola</b>', content: 'not for wire', authorName: 'not for wire' }]; } }, agentSettings: { async findUnique() { return { ...DEFAULT_SETTINGS, enabled: true }; } } });
  const service = new AgentService(async () => ({ id: 'a', name: 'A', role: 'ADMIN' }), repo);
  const result = await service.tools({ name: 'search_public_posts', arguments: { query: ' pública ', limit: 3 } });
  assert.deepEqual(result, { status: 'ok', items: [{ id: 'p', title: 'Público', slug: 'p', excerpt: 'Hola' }] });
  assert.deepEqual(captured.select, { id: true, title: true, slug: true, excerpt: true });
  assert.equal(captured.where.status, 'PUBLISHED'); assert.equal(captured.where.visibility, 'PUBLIC');
  assert.ok(captured.where.publishedAt.lte instanceof Date); assert.equal(captured.take, 3);
  assert.deepEqual(captured.where.OR, [{ title: { contains: 'pública', mode: 'insensitive' } }, { excerpt: { contains: 'pública', mode: 'insensitive' } }]);
});

test('bootstrap uses only approved pointer, bounded select; disabled avoids approved and blog queries', async () => {
  let enabled = true; let queries = 0;
  const repo = createAgentRepository({
    async $queryRaw() { return []; },
    agentSettings: { async findUnique() { return { ...DEFAULT_SETTINGS, enabled }; } },
    agentKnowledge: { async findMany(options) { queries++; assert.deepEqual(options, { where: { approvedRevision: { not: null } }, orderBy: { id: 'asc' }, take: 10, select: { id: true, approved: { select: { revision: true, title: true, content: true } } } }); return Array.from({ length: 10 }, (_, i) => ({ id: `k${i}`, approved: { revision: 1, title: 'T', content: 'x'.repeat(4000) } })); } },
  });
  const service = new AgentService(async () => ({ id: 'a', name: 'A', role: 'ADMIN' }), repo);
  const result = await service.bootstrap(); assert.equal(result.knowledge.length, 7);
  assert.ok(result.knowledge.reduce((n, k) => n + k.title.length + k.content.length, 0) <= 32000);
  enabled = false; assert.deepEqual((await service.bootstrap()).knowledge, []);
  await assert.rejects(() => service.tools({ name: 'search_public_posts', arguments: { query: 'hola', limit: 1 } }), { status: 403 }); assert.equal(queries, 1);
});

test('settings missing defaults disabled without creation, CAS rejects conflict and duplicate initial creation', async () => {
  let writes = 0;
  const repo = createAgentRepository({ agentSettings: { async findUnique() { return null; }, async create() { writes++; throw { code: 'P2002' }; }, async updateMany(options) { writes++; assert.deepEqual(options.where, { id: 'default', version: 2 }); return { count: 0 }; } } });
  assert.deepEqual(await repo.getSettings(), DEFAULT_SETTINGS); assert.equal(writes, 0);
  await assert.rejects(() => repo.saveSettings(DEFAULT_SETTINGS, 0), { status: 409, message: 'Conflicto de versión' });
  await assert.rejects(() => repo.saveSettings(DEFAULT_SETTINGS, 2), { status: 409 }); assert.equal(writes, 2);
});

test('knowledge edit uses serializable transaction and CAS before append; publication retry has zero writes', async () => {
  let append = 0; let updates = 0; let wins = true;
  const tx = {
    agentKnowledge: {
      async findUnique() { return { id: 'k', version: 2, latestRevision: 1, approvedRevision: 1, revisions: [{ revision: 1, title: 'T', content: 'C' }] }; },
      async updateMany(options) { updates++; assert.deepEqual(options.where, { id: 'k', version: 2 }); return { count: wins ? 1 : 0 }; },
    },
    agentKnowledgeRevision: { async create(options) { append++; assert.deepEqual(options.data, { knowledgeId: 'k', revision: 2, title: 'Nuevo', content: 'Texto' }); } },
  };
  const repo = createAgentRepository({ async $transaction(op, options) { assert.equal(options.isolationLevel, 'Serializable'); return op(tx); } });
  const service = new AgentService(async () => ({ id: 'a', name: 'A', role: 'ADMIN' }), repo);
  await service.approveKnowledge('k', 1, 1); assert.equal(updates, 0); assert.equal(append, 0);
  assert.equal((await service.editKnowledge('k', 2, 'Nuevo', 'Texto')).latestRevision, 2); assert.equal(append, 1);
  wins = false; await assert.rejects(() => service.editKnowledge('k', 2, 'Nuevo', 'Texto'), { status: 409 }); assert.equal(append, 1);
});

test('actual identity is re-read for each runtime call and mutation, including missing/inactive access role', async () => {
  let user = { id: 'actual' }; let identityReads = 0; let rowReads = 0; let settingsReads = 0;
  let row = { id: 'actual', name: 'Real', role: 'ADMIN', accessRoleId: 'r', accessRole: { isActive: true } };
  const identity = createActualAgentIdentity(async () => { identityReads++; return user; }, async id => { rowReads++; assert.equal(id, 'actual'); return row; });
  const service = new AgentService(identity, { async getSettings() { settingsReads++; return DEFAULT_SETTINGS; } });
  assert.equal((await service.bootstrap()).actor.id, 'actual');
  for (const accessRole of [{ isActive: false }, null]) {
    row = { ...row, accessRole };
    await assert.rejects(() => service.bootstrap(), { status: 403 });
    await assert.rejects(() => service.createKnowledge('T', 'C'), { status: 403 });
  }
  row = { ...row, accessRole: { isActive: true }, role: 'PARENT' };
  await assert.rejects(() => service.bootstrap(), { status: 403 });
  user = null; await assert.rejects(() => service.bootstrap(), { status: 401 });
  assert.equal(identityReads, 7); assert.equal(rowReads, 6); assert.equal(settingsReads, 1);
});

test('malformed UTF8, wrong media type and streaming body overflow are JSON errors with no-store', async () => {
  let calls = 0;
  const handlers = createAgentHandlers(new AgentService(async () => { calls++; return null; }, {}));
  for (const [body, type, status] of [[new Uint8Array([255]), 'application/json', 400], ['{}', 'text/plain', 400], [new Uint8Array(4097), 'application/json', 413]]) {
    const res = await handlers.POST(new Request('https://koru.test/api/agent/tools', { method: 'POST', headers: { origin: 'https://koru.test', 'content-type': type }, body }));
    assert.equal(res.status, status); assert.deepEqual(await res.json(), { error: status === 413 ? 'Solicitud demasiado grande' : 'Solicitud inválida' }); assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  assert.equal(calls, 0);
});
