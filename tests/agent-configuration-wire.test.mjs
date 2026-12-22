import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentService, DEFAULT_SETTINGS, createAgentHandlers } from '../src/modules/agent/core.ts';
import { createAgentRepository } from '../src/modules/agent/repository.ts';
import { ConfigurationService, emptyConfiguration } from '../src/modules/agent/configuration.ts';
const fields = { name: 'Koru', presentation: 'Ayuda', tone: 'Claro', response_length: 'Breve', additional_guidelines: '' };
test('actual bootstrap HTTP and repository expose only current publication; legacy settings unchanged and disabled avoids identity queries', async () => {
  let publication = null; let queries = 0; let enabled = true;
  const repo = createAgentRepository({
    agentSettings: { async findUnique() { return { ...DEFAULT_SETTINGS, enabled, instructions: 'x'.repeat(8000) }; } },
    agentKnowledge: { async findMany() { return []; } },
    async $queryRaw(strings) { queries++; const sql = strings.join('?'); assert.ok(sql.includes('JOIN "AgentIdentityPublication"')); assert.ok(!sql.includes('draft')); return publication ? [publication] : []; },
  });
  const handlers = createAgentHandlers(new AgentService(async () => ({ id: 'a', name: 'Ana', role: 'ADMIN' }), repo));
  const get = async expected => {
    const res = await handlers.GET(); assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json(); assert.deepEqual(body, { actor: { id: 'a', name: 'Ana' }, settings: { ...DEFAULT_SETTINGS, enabled, instructions: 'x'.repeat(8000) }, knowledge: [], ...expected });
  };
  await get({});
  publication = { publication_id: 'p1', revision: 1, fields }; await get({ published_identity: publication });
  const before = queries; enabled = false; await get({}); assert.equal(queries, before);
});
test('every new service action uses fresh actual AgentService authorization before repository access', async () => {
  let actor = { id: 'a', name: 'Ana', role: 'ADMIN' }; let reads = 0; let writes = 0; let auth = 0;
  const agent = new AgentService(async () => { auth++; return actor; }, {});
  const service = new ConfigurationService(() => agent.authorize(), { async read() { reads++; return emptyConfiguration(); }, async change() { writes++; throw Error('must not write'); } });
  for (const denied of [null, { role: 'PARENT' }, { role: 'ADMIN', accessRoleId: 'r', accessRoleActive: false }, { role: 'SUPERADMIN', accessRoleId: 'r', accessRoleActive: null }]) {
    actor = denied;
    for (const operation of [() => service.view(), () => service.save({ generation: 0, fields }), () => service.publish({ generation: 0, draftVersion: 0, confirm: true }), () => service.restore({ generation: 0, publicationId: 'p', confirm: true })]) await assert.rejects(operation, { status: denied ? 403 : 401, message: denied ? 'Acceso denegado' : 'No autenticado' });
  }
  assert.equal(auth, 16); assert.equal(reads, 0); assert.equal(writes, 0);
});
