import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigurationService, emptyConfiguration } from '../src/modules/agent/configuration.ts';
import { AgentService, DEFAULT_SETTINGS } from '../src/modules/agent/core.ts';
const fields = { name: 'Koru', presentation: 'Asistente', tone: 'Cordial', response_length: 'Breve', additional_guidelines: '' };
function fixture() {
  let actor = { id: 'a', name: 'Ana', role: 'ADMIN' };
  let state = emptyConfiguration(); let writes = 0;
  const repo = {
    async read() { return structuredClone(state); },
    async change(expected, mutate) {
      if (expected !== state.generation) throw Object.assign(new Error('Conflicto de versión'), { status: 409 });
      const next = mutate(structuredClone(state)); state = next; writes++; return structuredClone(state);
    },
  };
  const service = new ConfigurationService(async () => {
    if (!actor) throw Object.assign(new Error('No autenticado'), { status: 401 });
    if (actor.role !== 'ADMIN') throw Object.assign(new Error('Acceso denegado'), { status: 403 });
    return actor;
  }, repo);
  return { service, repo, actor: a => actor = a, writes: () => writes };
}
test('saved draft, publication confirmation, exact draft version, restore preserves draft/history and bootstrap wire', async () => {
  const f = fixture();
  let s = await f.service.save({ generation: 0, fields });
  assert.equal(s.draftVersion, 1); assert.equal(s.currentPublicationId, null);
  s = await f.service.publish({ generation: 1, draftVersion: 1, confirm: true });
  assert.equal(s.history[0].revision, 1); assert.equal(s.history[0].authorName, 'Ana'); assert.ok(Date.parse(s.history[0].createdAt));
  const first = s.history[0];
  s = await f.service.save({ generation: 2, fields: { ...fields, name: 'Borrador privado' } });
  const draft = structuredClone(s.draft);
  s = await f.service.restore({ generation: 3, publicationId: first.id, confirm: true });
  assert.deepEqual(s.draft, draft); assert.equal(s.draftVersion, 2); assert.equal(s.history.length, 2);
  assert.deepEqual(s.history[1].fields, fields); assert.notEqual(s.history[1].id, first.id);
  const runtime = new AgentService(async () => ({ id: 'a', name: 'Ana', role: 'ADMIN' }), {
    async getSettings() { return { ...DEFAULT_SETTINGS, enabled: true, instructions: 'x'.repeat(8000) }; },
    async approvedKnowledge() { return []; },
    async publishedIdentity() { const state = await f.service.view(); const p = state.history.find(p => p.id === state.currentPublicationId); return { publication_id: p.id, revision: p.revision, fields: p.fields }; },
  });
  const boot = await runtime.bootstrap();
  assert.deepEqual(boot.published_identity.fields, fields); assert.equal(boot.published_identity.revision, 2);
  assert.equal(boot.settings.instructions.length, 8000); assert.ok(!JSON.stringify(boot).includes('Borrador privado'));
});
test('each invalid action and stale generation rejects without any state or counter changes', async () => {
  const f = fixture();
  await f.service.save({ generation: 0, fields });
  const cases = [
    () => f.service.publish({ generation: 1, draftVersion: 1, confirm: false }),
    () => f.service.publish({ generation: 1, draftVersion: 2, confirm: true }),
    () => f.service.publish({ generation: 0, draftVersion: 1, confirm: true }),
    () => f.service.restore({ generation: 1, publicationId: 'missing', confirm: true }),
    () => f.service.restore({ generation: 1, publicationId: 'missing', confirm: false }),
    () => f.service.save({ generation: -1, fields }),
    () => f.service.save({ generation: 1, fields: { ...fields, extra: 'no' } }),
    ...Object.entries({ name: 100, presentation: 1000, tone: 200, response_length: 200, additional_guidelines: 2000 }).map(([key, max]) => () => f.service.save({ generation: 1, fields: { ...fields, [key]: '😀'.repeat(max + 1) } })),
    ...['name', 'presentation', 'tone', 'response_length'].map(key => () => f.service.save({ generation: 1, fields: { ...fields, [key]: '  ' } })),
  ];
  for (const op of cases) { const before = await f.service.view(); const writes = f.writes(); await assert.rejects(op); assert.deepEqual(await f.service.view(), before); assert.equal(f.writes(), writes); }
  for (const op of ['save', 'publish', 'restore', 'view']) { f.actor(null); await assert.rejects(() => f.service[op]({}), { status: 401 }); }
});
test('Unicode inclusive boundaries and first publish requires saved draft; concurrent CAS has one winner', async () => {
  const f = fixture();
  await assert.rejects(() => f.service.publish({ generation: 0, draftVersion: 0, confirm: true }));
  const maximal = { name: '😀'.repeat(100), presentation: '😀'.repeat(1000), tone: '😀'.repeat(200), response_length: '😀'.repeat(200), additional_guidelines: '😀'.repeat(2000) };
  await f.service.save({ generation: 0, fields: maximal });
  const outcomes = await Promise.allSettled([f.service.publish({ generation: 1, draftVersion: 1, confirm: true }), f.service.save({ generation: 1, fields })]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  const s = await f.service.view(); assert.equal(s.generation, 2); assert.equal(s.history.length, 1);
  assert.deepEqual(s.history[0].fields, maximal);
});
