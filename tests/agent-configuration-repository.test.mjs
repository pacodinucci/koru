import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfigurationRepository } from '../src/modules/agent/configuration-repository.ts';
import { ConfigurationService } from '../src/modules/agent/configuration.ts';
const fields = { name: 'Koru', presentation: 'Ayuda', tone: 'Claro', response_length: 'Breve', additional_guidelines: '' };
// Transactional SQL adapter double. Real PostgreSQL constraints/locks require the isolated acceptance probe.
function database() {
  let state = null; let history = []; let tail = Promise.resolve(); let failInsert = false;
  const db = {
    async $transaction(operation, options) {
      assert.ok(['ReadCommitted', 'RepeatableRead'].includes(options.isolationLevel));
      const previous = tail; let release; tail = new Promise(resolve => release = resolve); await previous;
      const before = structuredClone({ state, history }); let locked = false;
      const tx = {
        async $queryRaw(strings) {
          const sql = strings.join('?');
          if (sql.includes('pg_advisory_xact_lock')) { locked = true; return []; }
          if (sql.includes('FROM "AgentIdentityState"')) return state ? [structuredClone(state)] : [];
          if (sql.includes('FROM "AgentIdentityPublication"')) return structuredClone(history);
          throw Error(`Unexpected query ${sql}`);
        },
        async $executeRaw(strings, ...values) {
          assert.equal(locked, true, 'every write must hold the singleton transaction lock');
          const sql = strings.join('?');
          if (sql.startsWith('INSERT INTO "AgentIdentityState"')) { assert.equal(state, null); state = { generation: 0, draftVersion: 0 }; }
          else if (sql.startsWith('UPDATE "AgentIdentityState" SET generation')) {
            if (state.generation !== values[6]) return 0;
            state = { ...state, generation: values[0], draftVersion: values[1], draft: JSON.parse(values[2]), draftAuthorId: values[3], draftAuthorName: values[4], draftSavedAt: values[5] };
          } else if (sql.startsWith('INSERT INTO "AgentIdentityPublication"')) {
            if (failInsert) throw Error('simulated insert failure');
            history.push({ id: values[0], revision: values[1], fields: JSON.parse(values[2]), authorId: values[3], authorName: values[4], createdAt: values[5] });
          } else if (sql.startsWith('UPDATE "AgentIdentityState" SET "currentPublicationId"')) state.currentPublicationId = values[0];
          else throw Error(`Unexpected write ${sql}`);
          return 1;
        },
      };
      try { return await operation(tx); }
      catch (error) { state = before.state; history = before.history; throw error; }
      finally { release(); }
    },
  };
  return { db, fail: value => failInsert = value };
}
test('public repository serializes absent first writes and all later CAS operations; failed publication rolls back generation', async () => {
  const f = database(); const repo = createConfigurationRepository(f.db);
  const service = new ConfigurationService(async () => ({ id: 'a', name: 'Ana', role: 'ADMIN' }), repo);
  assert.equal((await service.view()).generation, 0);
  const first = await Promise.allSettled([service.save({ generation: 0, fields }), service.save({ generation: 0, fields: { ...fields, name: 'Losing draft' } })]);
  assert.equal(first.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(first.find(r => r.status === 'rejected').reason.status, 409);
  assert.equal((await service.view()).generation, 1);
  f.fail(true); const before = await service.view();
  await assert.rejects(() => service.publish({ generation: 1, draftVersion: 1, confirm: true }), /simulated insert failure/);
  assert.deepEqual(await service.view(), before);
  f.fail(false);
  const results = await Promise.allSettled([service.publish({ generation: 1, draftVersion: 1, confirm: true }), service.save({ generation: 1, fields })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  let s = await service.view(); assert.equal(s.generation, 2); assert.equal(s.history.length, 1);
  s = await service.restore({ generation: 2, publicationId: s.history[0].id, confirm: true });
  assert.equal(s.generation, 3); assert.equal(s.history.length, 2); assert.deepEqual(s.draft, fields);
  const snapshot = await service.view();
  await assert.rejects(() => service.restore({ generation: 2, publicationId: s.history[0].id, confirm: true }), { status: 409, message: 'Conflicto de versión' });
  assert.deepEqual(await service.view(), snapshot);
});
