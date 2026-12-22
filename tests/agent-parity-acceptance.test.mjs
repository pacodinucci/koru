import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { baselineSchema, cleanEnvironment, assertInvocation, assertOwner, shouldStage, DATABASE_URL, APP_URL } from '../scripts/agent-parity-acceptance.mjs';

test('only the no-argument acceptance entrypoint or guard-only mode is public', () => {
  assert.doesNotThrow(() => assertInvocation([]));
  assert.doesNotThrow(() => assertInvocation(['--guard-only']));
  for (const args of [['prepare'], ['--database-url', DATABASE_URL], ['--origin', APP_URL], ['--resume'], ['--guard-only', 'extra']]) {
    assert.throws(() => assertInvocation(args), /Usage:/);
  }
});
test('owner identity binds directory, role, database and both loopback ports', () => {
  const directory = '/project/.tmp-agent-parity-acceptance';
  const marker = { kind: 'koru-agent-parity-v1', directory, databaseUrl: DATABASE_URL, appUrl: APP_URL };
  assert.doesNotThrow(() => assertOwner(marker, directory));
  for (const key of Object.keys(marker)) assert.throws(() => assertOwner({ ...marker, [key]: 'foreign' }, directory), /non-owned/);
  assert.throws(() => assertOwner(null, directory), /non-owned/);
});
test('environment ignores inherited database, dotenv, provider, proxy and PostgreSQL settings', () => {
  const env = cleanEnvironment('/project/.tmp-agent-parity-acceptance', { PATH: '/bin', DATABASE_URL: 'real', PGHOST: 'real', OPENAI_API_KEY: 'not-read', NODE_OPTIONS: '--env-file=.env', HTTPS_PROXY: 'real', HOME: '/outside', TEMP: '/outside' });
  assert.equal(env.DATABASE_URL, DATABASE_URL);
  assert.equal(env.APP_URL, APP_URL);
  assert.equal(env.PATH, '/bin');
  for (const key of ['PGHOST', 'OPENAI_API_KEY', 'NODE_OPTIONS', 'HTTPS_PROXY']) assert.equal(env[key], undefined);
  for (const key of ['HOME', 'TEMP', 'TMP', 'TMPDIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE']) assert.equal(env[key], path.join('/project/.tmp-agent-parity-acceptance', 'runtime'));
});
test('baseline removes exactly five whole agent models and preserves other schema text', () => {
  const names = ['AgentSettings', 'AgentKnowledge', 'AgentKnowledgeRevision', 'AgentIdentityState', 'AgentIdentityPublication'];
  const schema = 'model user {\n id String @id\n}\n' + names.map(n => `model ${n} {\n id String @id\n}\n`).join('');
  assert.equal(baselineSchema(schema), 'model user {\n id String @id\n}\n');
  assert.throws(() => baselineSchema(schema.replace('model AgentSettings', 'model Unexpected')), /five/);
});
test('staging rejects redirects, environment and credential files but preserves normal configuration', () => {
  for (const name of ['.env', '.env.local', 'credentials.json', 'secret.key', '.git', 'node_modules', '.next']) assert.equal(shouldStage(name, false), false, name);
  assert.equal(shouldStage('source.ts', true), false);
  for (const name of ['src', 'public', 'config', 'tsconfig.json', 'next.config.ts']) assert.equal(shouldStage(name, false), true, name);
});
