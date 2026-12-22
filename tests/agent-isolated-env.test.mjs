import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DATABASE_URL, cleanEnvironment, assertTarget, assertOwner, baselineSchema, shouldStage, assertCompletionEligible } from '../scripts/agent-isolated-env.mjs';

test('fixed target refuses alternative hosts, accounts, databases, options and credentials', () => {
  assert.doesNotThrow(() => assertTarget(DATABASE_URL));
  for (const target of [undefined, '', 'postgresql://agent_test@localhost:55557/agent_e2e', DATABASE_URL + '?sslmode=require', DATABASE_URL.replace('agent_e2e','production'), DATABASE_URL.replace('agent_test@','agent_test:password@')]) {
    assert.throws(() => assertTarget(target), /Refusing non-disposable database target/);
  }
});
test('ownership refuses absent, foreign, incomplete or relocated markers', () => {
  const directory = '/project/.tmp-agent-e2e';
  const marker = { kind: 'koru-agent-disposable-v1', directory, databaseUrl: DATABASE_URL };
  assert.doesNotThrow(() => assertOwner(marker, directory));
  for (const value of [null, {}, {...marker, kind:'other'}, {...marker, directory:'/other'}, {...marker, databaseUrl: DATABASE_URL + 'x'}]) {
    assert.throws(() => assertOwner(value, directory), /Refusing non-owned cluster/);
  }
});
test('completion eligibility requires preparing ownership and positively established database absence', () => {
  const directory = '/project/.tmp-agent-e2e';
  const marker = { kind: 'koru-agent-disposable-v1', directory, databaseUrl: DATABASE_URL, state: 'preparing' };
  assert.doesNotThrow(() => assertCompletionEligible(marker, directory, true));
  for (const state of ['ready', 'failed', undefined, '']) {
    assert.throws(() => assertCompletionEligible({...marker, state}, directory, true), /Completion requires preparing marker/);
  }
  for (const databaseAbsent of [false, undefined, null, 1, 'true']) {
    assert.throws(() => assertCompletionEligible(marker, directory, databaseAbsent), /Completion requires absent agent_e2e database/);
  }
  for (const invalid of [null, {...marker, directory:'/other'}, {...marker, databaseUrl:DATABASE_URL + 'x'}]) {
    assert.throws(() => assertCompletionEligible(invalid, directory, true), /Refusing non-owned cluster/);
  }
});
test('rejected completion eligibility leaves caller marker and counters unchanged', () => {
  const marker = {kind:'koru-agent-disposable-v1', directory:'/project/.tmp-agent-e2e', databaseUrl:DATABASE_URL, state:'preparing', counters:{schema:0,seed:0}};
  const before = structuredClone(marker);
  assert.throws(() => assertCompletionEligible(marker, marker.directory, false), /Completion requires absent agent_e2e database/);
  assert.deepEqual(marker, before);
});
test('allowlist drops all inherited providers, dotenv hooks, proxies, tracing and PG overrides', () => {
  const env = cleanEnvironment({ PATH:'tools', SystemRoot:'windows', TEMP:'temp', OPENAI_API_KEY:'forbidden', DATABASE_URL:'forbidden', NODE_OPTIONS:'--require dotenv/config', HTTPS_PROXY:'forbidden', OTEL_EXPORTER_OTLP_ENDPOINT:'forbidden', PGHOST:'forbidden', HOME:'forbidden' });
  assert.equal(env.PATH, 'tools');
  assert.equal(env.DATABASE_URL, DATABASE_URL);
  assert.equal(env.BETTER_AUTH_URL, 'http://127.0.0.1:3157');
  assert.equal(env.NEXT_TELEMETRY_DISABLED, '1');
  for (const key of ['OPENAI_API_KEY','NODE_OPTIONS','HTTPS_PROXY','OTEL_EXPORTER_OTLP_ENDPOINT','PGHOST','HOME']) assert.equal(env[key], undefined);
});
test('stage excludes env files, symlinks and generated/dependency directories at any depth', () => {
  for (const name of ['.env','.env.local','.git','node_modules','.next']) assert.equal(shouldStage(name, false), false);
  assert.equal(shouldStage('innocent.ts', true), false);
  assert.equal(shouldStage('page.tsx', false), true);
});
test('baseline removes exactly the three Agent models and preserves other schema', () => {
  const schema = 'datasource db { provider = "postgresql" }\n' + ['AgentSettings','AgentKnowledge','AgentKnowledgeRevision','User'].map(name => `model ${name} {\n id String @id\n}\n`).join('');
  assert.equal(baselineSchema(schema), 'datasource db { provider = "postgresql" }\nmodel User {\n id String @id\n}\n');
  assert.throws(() => baselineSchema('model User {}'), /Expected three Agent models/);
});
test('CLI rejects unknown command with exact output before any preparation', () => {
  const result = spawnSync(process.execPath, ['scripts/agent-isolated-env.mjs','reset'], {encoding:'utf8'});
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Usage: node scripts/agent-isolated-env.mjs prepare|complete|serve|status|stop\n');
});
