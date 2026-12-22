import fs from 'node:fs/promises';
import { appendFileSync, openSync, closeSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

export const DATABASE_URL = 'postgresql://agent_test@127.0.0.1:55557/agent_e2e';
const APP_URL = 'http://127.0.0.1:3157';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, '.tmp-agent-e2e');
const pgdata = path.join(directory, 'pgdata');
const setup = path.join(directory, 'setup');
const app = path.join(directory, 'app');
const markerPath = path.join(directory, 'owner.json');
const log = path.join(setup, 'setup.log');
const migrationPath = 'prisma/migrations/20261201090000_agent_foundation/migration.sql';

export function assertTarget(target) {
  if (target !== DATABASE_URL) throw new Error('Refusing non-disposable database target');
}
export function assertOwner(marker, expectedDirectory) {
  if (!marker || marker.kind !== 'koru-agent-disposable-v1' || marker.directory !== expectedDirectory || marker.databaseUrl !== DATABASE_URL) {
    throw new Error('Refusing non-owned cluster');
  }
}
export function assertCompletionEligible(marker, expectedDirectory, databaseAbsent) {
  assertOwner(marker, expectedDirectory);
  if (marker.state !== 'preparing') throw new Error('Completion requires preparing marker');
  if (databaseAbsent !== true) throw new Error('Completion requires absent agent_e2e database');
}
export function cleanEnvironment(source = process.env) {
  const result = {};
  for (const [key, value] of Object.entries(source)) {
    if (['path', 'systemroot', 'windir', 'temp', 'tmp', 'comspec', 'pathext'].includes(key.toLowerCase())) result[key] = value;
  }
  return Object.assign(result, {
    DATABASE_URL, BETTER_AUTH_URL: APP_URL, APP_URL,
    BETTER_AUTH_SECRET: 'Agent-Disposable-Auth-Secret-Only-2026-Not-Production',
    NEXT_PUBLIC_APP_URL: APP_URL, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development',
  });
}
export function shouldStage(name, isSymlink) {
  return !isSymlink && !name.startsWith('.env') && !['.git', 'node_modules', '.next'].includes(name);
}
export function baselineSchema(schema) {
  let removed = 0;
  const result = schema.replace(/^model (AgentSettings|AgentKnowledge|AgentKnowledgeRevision) \{[^}]*\}\r?\n/gm, () => { removed++; return ''; });
  if (removed !== 3) throw new Error('Expected three Agent models');
  return result;
}
async function exists(target) {
  try { await fs.lstat(target); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
// Reject redirects before following any owned filesystem path. node_modules is the sole intentional junction.
async function safeTree(target) {
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Refusing outside-project path');
  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    if (await exists(current) && (await fs.lstat(current)).isSymbolicLink()) throw new Error('Refusing redirected isolated path');
  }
}
async function owner() {
  await safeTree(markerPath);
  await safeTree(pgdata);
  let marker;
  try { marker = JSON.parse(await fs.readFile(markerPath, 'utf8')); } catch { throw new Error('Refusing non-owned cluster'); }
  assertOwner(marker, directory);
  assertTarget(marker.databaseUrl);
  return marker;
}
function run(binary, args, { cwd = setup, input, timeout = 120000, allowed = [0], fileIO = false } = {}) {
  // Windows postgres can retain pg_ctl's pipe handles after pg_ctl exits. Use regular files
  // for startup, so successful daemon startup cannot keep spawnSync's pipes open.
  const outputPaths = ['pg-control.stdout.log', 'pg-control.stderr.log'].map(name => path.join(setup, name));
  const handles = fileIO ? outputPaths.map(name => openSync(name, 'a')) : [];
  let result;
  try {
    result = spawnSync(binary, args, { cwd, env: cleanEnvironment(), input, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...(fileIO ? { stdio: ['ignore', ...handles] } : {}) });
  } finally { for (const handle of handles) closeSync(handle); }
  if (fileIO) [result.stdout, result.stderr] = outputPaths.map(name => readFileSync(name, 'utf8'));
  appendFileSync(log, JSON.stringify({ binary, args, exitCode: result.status, signal: result.signal, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error?.message }) + '\n');
  if (result.error || !allowed.includes(result.status)) throw new Error(`${path.basename(binary)} failed (exit ${result.status}, ${result.error?.code ?? 'see setup.log'})`);
  return result;
}
async function guardedControl(args, options) {
  await owner();
  return run('pg_ctl', ['-D', pgdata, ...args], options);
}
async function runningIdentity() {
  await owner();
  await safeTree(path.join(pgdata, 'postmaster.pid'));
  const pid = (await fs.readFile(path.join(pgdata, 'postmaster.pid'), 'utf8')).split(/\r?\n/);
  if (path.resolve(pid[1]) !== pgdata || pid[3] !== '55557' || pid[5] !== '127.0.0.1') throw new Error('Refusing unexpected running cluster');
  await guardedControl(['status']);
}
async function sql(text, database = DATABASE_URL, maintenance = false) {
  // The only alternate connection is the fixed cluster's postgres maintenance database.
  assertTarget(maintenance ? DATABASE_URL : database);
  const maintenanceUrl = DATABASE_URL.replace('/agent_e2e', '/postgres');
  if (maintenance && database !== maintenanceUrl) throw new Error('Refusing non-disposable maintenance target');
  await runningIdentity();
  // Each psql process also checks actual server identity before executing any supplied SQL.
  const expected = pgdata.replaceAll('\\', '/').replaceAll("'", "''");
  const expectedDatabase = maintenance ? 'postgres' : 'agent_e2e';
  const guard = `DO $$ BEGIN IF replace(current_setting('data_directory'), chr(92), '/') <> '${expected}' OR current_setting('port') <> '55557' OR current_setting('listen_addresses') <> '127.0.0.1' OR current_user <> 'agent_test' OR current_database() <> '${expectedDatabase}' THEN RAISE EXCEPTION 'Refusing non-owned server'; END IF; END $$;\n`;
  return run('psql', ['-X', '--no-password', '--dbname', database, '--set', 'ON_ERROR_STOP=1', '--single-transaction'], { input: guard + text });
}
async function assertDatabaseAbsent() {
  // Fail even for an empty target database: never adopt existing schema or seed state.
  await sql("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'agent_e2e') THEN RAISE EXCEPTION 'Completion requires absent agent_e2e database'; END IF; END $$;", DATABASE_URL.replace('/agent_e2e', '/postgres'), true);
}
async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', () => reject(new Error(`Refusing occupied loopback port ${port}`)));
    socket.listen(port, '127.0.0.1', () => socket.close(resolve));
  });
}
async function copySafe(source, destination) {
  const stat = await fs.lstat(source);
  if (!shouldStage(path.basename(source), stat.isSymbolicLink())) return;
  if (stat.isDirectory()) {
    await fs.mkdir(destination, { recursive: true });
    for (const entry of await fs.readdir(source)) await copySafe(path.join(source, entry), path.join(destination, entry));
  } else if (stat.isFile()) await fs.copyFile(source, destination, 1); // COPYFILE_EXCL: never replace staged data
}
async function stage() {
  await fs.mkdir(app);
  for (const name of ['src', 'public', 'config', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs']) {
    if (await exists(path.join(root, name))) await copySafe(path.join(root, name), path.join(app, name));
  }
  await fs.symlink(path.join(root, 'node_modules'), path.join(app, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
}
async function prepare() {
  await safeTree(directory);
  // No resume, overwrite, reset, or reuse: existing partial and ready environments are both refused.
  if (await exists(directory)) throw new Error('Refusing existing .tmp-agent-e2e; no automatic reset or reuse');
  await assertPortFree(55557);
  await assertPortFree(3157);
  await fs.mkdir(setup, { recursive: true });
  await fs.writeFile(markerPath, JSON.stringify({ kind: 'koru-agent-disposable-v1', directory, databaseUrl: DATABASE_URL, state: 'preparing' }, null, 2), { flag: 'wx' });
  await owner();
  await stage();
  const schema = baselineSchema(await fs.readFile(path.join(root, 'prisma/schema.prisma'), 'utf8'));
  await fs.writeFile(path.join(setup, 'baseline.prisma'), schema, { flag: 'wx' });
  // Explicit local config + isolated cwd: never discover the root dotenv-loading prisma.config.ts.
  await fs.writeFile(path.join(setup, 'prisma.config.ts'), 'export default { schema: "./baseline.prisma" };\n', { flag: 'wx' });
  run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', path.join(setup, 'baseline.prisma'), '--script', '--output', path.join(setup, 'baseline.sql'), '--config', path.join(setup, 'prisma.config.ts')]);
  const baseline = await fs.readFile(path.join(setup, 'baseline.sql'), 'utf8');
  if (!baseline.includes('CREATE TABLE "user"') || baseline.includes('CREATE TABLE "AgentSettings"')) throw new Error('Refusing empty or unexpected baseline SQL');
  await owner();
  run('initdb', ['-D', pgdata, '-U', 'agent_test', '--auth-local=reject', '--auth-host=reject', '--encoding=UTF8', '--locale=C']);
  // Replace only our newly initialized HBA; trust is restricted to this disposable role on loopback.
  await fs.writeFile(path.join(pgdata, 'pg_hba.conf'), 'host all agent_test 127.0.0.1/32 trust\nhost all all 0.0.0.0/0 reject\nhost all all ::0/0 reject\n');
  await guardedControl(['-l', path.join(directory, 'pg.log'), '-o', '-h 127.0.0.1 -p 55557', '-w', '-t', '30', 'start'], { timeout: 45000, fileIO: true });
  await runningIdentity();
  // createdb's sole maintenance connection is the same fixed host/port/account, database postgres.
  assertTarget(DATABASE_URL);
  run('createdb', ['--no-password', '--maintenance-db', 'postgresql://agent_test@127.0.0.1:55557/postgres', '--owner', 'agent_test', 'agent_e2e']);
  await initializeDatabase(baseline);
}
async function initializeDatabase(baseline, completion = false) {
  const feature = await fs.readFile(path.join(root, migrationPath), 'utf8');
  await fs.writeFile(path.join(setup, 'feature.sql'), feature, { flag: 'wx' });
  // Hash in an allowlisted subprocess rather than importing application configuration or auth callbacks.
  const hash = run(process.execPath, ['--input-type=module', '-e', "import { hashPassword } from 'better-auth/crypto'; console.log(await hashPassword('Agent-Disposable-Only-2026!'));"], { cwd: app }).stdout.trim();
  if (!/^[a-f0-9]+:[a-f0-9]+$/i.test(hash)) throw new Error('Unexpected password hash format');
  // Baseline, actual feature migration, and fixtures commit atomically in the newly created DB.
  await sql(`${baseline}\n${feature}\n
INSERT INTO "user" (id,name,email,role,"emailVerified","createdAt","updatedAt") VALUES
('agent-admin','Synthetic Admin','agent-admin@example.test','ADMIN',true,now(),now()),
('agent-parent','Synthetic Parent','agent-parent@example.test','PARENT',true,now(),now());
INSERT INTO "account" (id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES
('agent-admin','agent-admin','credential','agent-admin','${hash}',now(),now()),
('agent-parent','agent-parent','credential','agent-parent','${hash}',now(),now());
INSERT INTO "AgentSettings" (id,enabled,model,instructions,version) VALUES ('default',true,'gpt-4.1-mini','Responde solo consultas públicas con las herramientas autorizadas.',1);
INSERT INTO "AgentKnowledge" (id,version,"latestRevision") VALUES ('synthetic-rule',1,1);
INSERT INTO "AgentKnowledgeRevision" ("knowledgeId",revision,title,content) VALUES ('synthetic-rule',1,'Regla sintética','Atendemos consultas públicas.');
UPDATE "AgentKnowledge" SET "approvedRevision"=1 WHERE id='synthetic-rule';
INSERT INTO "BlogPost" (id,slug,title,excerpt,content,status,visibility,"publishedAt","createdAt","updatedAt") VALUES
('agent-public-post','agent-public-post','Consulta sintética pública','Información pública sintética.','Atendemos consultas públicas.','PUBLISHED','PUBLIC',now(),now(),now()),
('agent-private-post','agent-private-post','Consulta sintética privada','Información privada sintética.','No debe aparecer en herramientas públicas.','PUBLISHED','MEMBERS',now(),now(),now());
`);
  const verification = await sql('SELECT id,enabled,model,version FROM "AgentSettings"; SELECT email,role FROM "user" ORDER BY email; SELECT title,content FROM "AgentKnowledgeRevision"; SELECT slug,status,visibility FROM "BlogPost" ORDER BY slug;');
  await fs.writeFile(path.join(setup, 'evidence.json'), JSON.stringify({ ready: true, command: completion ? 'complete' : 'prepare', databaseUrl: DATABASE_URL, appUrl: APP_URL, baseline: 'current-schema baseline + actual feature SQL; NOT full historical migration chain', migration: migrationPath, noProductionEnv: true, appStarted: false, startupReexecuted: false, startupFileIOVerified: false, previousFailure: completion ? 'failure-prepare.json' : null, baselineFile: completion ? 'complete-baseline.sql' : 'baseline.sql', verification: verification.stdout }, null, 2), completion ? {} : { flag: 'wx' });
  const marker = await owner();
  await fs.writeFile(markerPath, JSON.stringify({ ...marker, state: 'ready' }, null, 2));
  console.log(`READY database=${DATABASE_URL} app=${APP_URL} (not started)`);
  console.log('Evidence: .tmp-agent-e2e/setup/evidence.json; commands: .tmp-agent-e2e/setup/setup.log');
  console.log('LIMITATION: current-schema baseline + feature SQL, NOT full historical migration chain.');
}
async function complete() {
  const marker = await owner();
  if (marker.state !== 'preparing') throw new Error('Completion requires preparing marker');
  await safeTree(setup);
  await safeTree(app);
  await assertDatabaseAbsent(); // Includes postmaster metadata + actual SQL identity checks.
  assertCompletionEligible(marker, directory, true);
  const previousPath = path.join(setup, 'evidence.json');
  await safeTree(previousPath);
  const previous = JSON.parse(await fs.readFile(previousPath, 'utf8'));
  if (previous.ready !== false || previous.databaseCreated !== false || previous.schemaApplied !== false || previous.seedApplied !== false) throw new Error('Refusing completion after possible schema or seed application');
  // Exclusive archive also acts as a one-attempt completion lock. Never overwrite the failed attempt.
  await fs.copyFile(previousPath, path.join(setup, 'failure-prepare.json'), 1);
  const baselinePath = path.join(setup, 'complete-baseline.sql');
  for (const name of ['complete-baseline.sql', 'complete-baseline.prisma', 'complete.config.ts', 'feature.sql']) {
    if (await exists(path.join(setup, name))) throw new Error('Refusing existing completion artifacts');
  }
  await fs.writeFile(path.join(setup, 'complete-baseline.prisma'), baselineSchema(await fs.readFile(path.join(root, 'prisma/schema.prisma'), 'utf8')), { flag: 'wx' });
  await fs.writeFile(path.join(setup, 'complete.config.ts'), 'export default { schema: "./complete-baseline.prisma" };\n', { flag: 'wx' });
  run(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', path.join(setup, 'complete-baseline.prisma'), '--script', '--output', baselinePath, '--config', path.join(setup, 'complete.config.ts')]);
  const baseline = await fs.readFile(baselinePath, 'utf8');
  if (!baseline.includes('CREATE TABLE "user"') || baseline.includes('CREATE TABLE "AgentSettings"')) throw new Error('Refusing empty or unexpected baseline SQL');
  // Recheck absence immediately before non-transactional CREATE DATABASE. createdb refuses races.
  await assertDatabaseAbsent();
  assertCompletionEligible(await owner(), directory, true);
  run('createdb', ['--no-password', '--maintenance-db', DATABASE_URL.replace('/agent_e2e', '/postgres'), '--owner', 'agent_test', 'agent_e2e']);
  await initializeDatabase(baseline, true);
}
async function main(command) {
  if (!['prepare', 'complete', 'serve', 'status', 'stop'].includes(command) || process.argv.length !== 3) throw new Error('Usage: node scripts/agent-isolated-env.mjs prepare|complete|serve|status|stop');
  if (command === 'prepare') return prepare();
  if (command === 'complete') return complete();
  const marker = await owner();
  await safeTree(setup);
  if (command === 'status') {
    const result = await guardedControl(['status'], { allowed: [0, 3] });
    console.log(JSON.stringify({ state: marker.state, databaseRunning: result.status === 0, databaseUrl: DATABASE_URL, appUrl: APP_URL, appStatus: 'not inspected or managed' }));
    return;
  }
  await runningIdentity();
  if (command === 'stop') {
    await guardedControl(['-w', '-t', '30', '-m', 'fast', 'stop'], { timeout: 45000 });
    console.log('Stopped owned disposable database only; application process not touched.');
    return;
  }
  if (marker.state !== 'ready') throw new Error('Environment is not ready; inspect setup evidence');
  await safeTree(app);
  await assertPortFree(3157);
  // The Next CLI receives the staged app explicitly as well as cwd. No root .env discovery.
  const child = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', app, '--webpack', '--hostname', '127.0.0.1', '--port', '3157'], { cwd: app, env: cleanEnvironment(), stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => { process.exitCode = code ?? 1; resolve(); }); });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
