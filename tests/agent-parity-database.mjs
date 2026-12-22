import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { owned, DIRECTORY, DATABASE_URL } from '../scripts/agent-parity-acceptance.mjs';

await owned();
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool, Client } = require('pg');
const { ConfigurationService, validateFields, IDENTITY_LIMITS } = await import('../src/modules/agent/configuration.ts');
const { createConfigurationRepository } = await import('../src/modules/agent/configuration-repository.ts');
const pool = new Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 15_000 });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const db = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 15_000 });
const evidence = { status: 'running', checks: [], blockers: [] };
const fields = { name: 'DB synthetic identity', presentation: 'Synthetic school assistant', tone: 'Clear', response_length: 'Brief', additional_guidelines: '' };
const service = new ConfigurationService(async () => ({ id: 'parity-admin', name: 'Parity Admin', role: 'ADMIN' }), createConfigurationRepository(prisma));
const check = name => evidence.checks.push(name);
async function rejected(operation, expected) {
  const before = await service.view();
  await assert.rejects(operation, expected);
  assert.deepEqual(await service.view(), before, 'Rejected input changed data, generation, draft version or immutable history');
}
async function constraint(text, parameters, code) {
  const before = await service.view();
  await db.query('BEGIN');
  try { await assert.rejects(() => db.query(text, parameters), error => error.code === code); }
  finally { await db.query('ROLLBACK'); }
  assert.deepEqual(await service.view(), before);
}
try {
  await db.connect();
  const identity = await db.query("SELECT current_database() AS db, current_user AS role, current_setting('port') AS port, current_setting('data_directory') AS directory");
  assert.deepEqual(identity.rows, [{ db: 'agent_parity_acceptance', role: 'agent_parity_acceptance', port: '55558', directory: path.join(DIRECTORY, 'pgdata').replaceAll('\\', '/') }]);
  const empty = await service.view();
  assert.equal(empty.generation, 0); assert.deepEqual(empty.history, []);
  const races = await Promise.allSettled([service.save({ generation: 0, fields }), service.save({ generation: 0, fields: { ...fields, name: 'Concurrent contender' } })]);
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(races.find(r => r.status === 'rejected').reason.status, 409);
  assert.equal(races.find(r => r.status === 'rejected').reason.message, 'Conflicto de versión');
  let state = await service.view();
  assert.equal(state.generation, 1); assert.equal(state.draftVersion, 1); assert.deepEqual(state.history, []);
  check('Actual Prisma raw-SQL repository: concurrent absent singleton writes serialize; one success/one exact 409; generation and draftVersion increment once');
  await rejected(() => service.save({ generation: 0, fields }), { status: 409, message: 'Conflicto de versión' });
  await rejected(() => service.publish({ generation: 1, draftVersion: 1, confirm: false }), { status: 400, message: 'Confirma la publicación' });
  await rejected(() => service.publish({ generation: 1, draftVersion: 0, confirm: true }), { status: 409, message: 'Conflicto de versión' });
  for (const [field, max] of Object.entries(IDENTITY_LIMITS)) {
    await rejected(() => service.save({ generation: 1, fields: { ...fields, [field]: '😀'.repeat(max + 1) } }), { status: 400, message: 'Solicitud inválida' });
    const boundary = { ...fields, [field]: '😀'.repeat(max) };
    validateFields(boundary);
    assert.equal((await db.query('SELECT agent_identity_fields_valid($1::jsonb) AS valid', [JSON.stringify(boundary)])).rows[0].valid, true);
  }
  for (const blank of ['', ' \t\n', '\u00a0', '\ufeff']) {
    await rejected(() => service.save({ generation: 1, fields: { ...fields, name: blank } }), { status: 400, message: 'Solicitud inválida' });
    const sqlValid = (await db.query('SELECT agent_identity_fields_valid($1::jsonb) AS valid', [JSON.stringify({ ...fields, name: blank })])).rows[0].valid;
    if (sqlValid !== false) evidence.blockers.push(`SQL/JS required-field whitespace mismatch: name=${JSON.stringify(blank)}; JS rejects, PostgreSQL agent_identity_fields_valid returns ${sqlValid} under LC_CTYPE=${(await db.query('SHOW lc_ctype')).rows[0].lc_ctype}`);
  }
  check('Public validation boundaries, Unicode code points and NBSP/BOM SQL parity measured; rejection snapshots include all counters/history');
  state = await service.publish({ generation: 1, draftVersion: 1, confirm: true });
  const first = structuredClone(state.history[0]);
  assert.equal(state.generation, 2); assert.equal(state.history.length, 1);
  assert.deepEqual(state.history[0].fields, state.draft);
  assert.equal(state.history[0].authorId, 'parity-admin');
  const cas = await Promise.allSettled([service.save({ generation: 2, fields }), service.save({ generation: 2, fields: { ...fields, name: 'Other contender' } })]);
  assert.equal(cas.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(cas.find(r => r.status === 'rejected').reason.status, 409);
  state = await service.view();
  assert.equal(state.generation, 3); assert.equal(state.draftVersion, 2); assert.deepEqual(state.history, [first]);
  const saved = structuredClone(state.draft);
  state = await service.restore({ generation: 3, publicationId: first.id, confirm: true });
  assert.equal(state.generation, 4); assert.equal(state.draftVersion, 2); assert.deepEqual(state.draft, saved);
  assert.deepEqual(state.history[0], first); assert.equal(state.history.length, 2); assert.equal(state.history[1].revision, 2);
  assert.notEqual(state.history[1].id, first.id);
  await rejected(() => service.restore({ generation: 3, publicationId: first.id, confirm: true }), { status: 409, message: 'Conflicto de versión' });
  await rejected(() => service.restore({ generation: 4, publicationId: first.id, confirm: false }), { status: 400, message: 'Confirma la restauración' });
  check('Publish and restore append immutable revisions, retain saved draft, and later CAS/stale errors leave counters/history unchanged');
  await constraint('UPDATE "AgentIdentityPublication" SET "authorName" = $1 WHERE id = $2', ['tampered', first.id], 'P0001');
  await constraint('INSERT INTO "AgentIdentityPublication" (id,revision,fields,"authorId","authorName") VALUES ($1,0,$2::jsonb,$3,$3)', ['invalid-revision', JSON.stringify(fields), 'parity-admin'], '23514');
  await constraint('INSERT INTO "AgentIdentityPublication" (id,revision,fields,"authorId","authorName") VALUES ($1,99,$2::jsonb,$3,$3)', ['invalid-fields', JSON.stringify({ ...fields, extra: 'not allowed' }), 'parity-admin'], '23514');
  await constraint('UPDATE "AgentIdentityState" SET "currentPublicationId" = $1', ['missing-publication'], '23503');
  await constraint('UPDATE "AgentIdentityState" SET generation = -1', [], '23514');
  check('Real PostgreSQL immutability trigger, positive revision, closed fields, publication FK and generation constraints reject and roll back');
  evidence.status = evidence.blockers.length ? 'blocked' : 'passed';
} catch (error) { evidence.status = 'failed'; evidence.failure = `${error.name}: ${error.message}`; }
finally {
  await prisma.$disconnect(); await pool.end(); await db.end();
  await fs.writeFile(path.join(DIRECTORY, 'database.json'), JSON.stringify(evidence, null, 2));
}
console.log(JSON.stringify(evidence));
if (evidence.status !== 'passed') process.exitCode = 1;
