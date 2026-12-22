import fs from 'node:fs/promises';
import { openSync, closeSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DATABASE_URL = 'postgresql://agent_parity_acceptance@127.0.0.1:55558/agent_parity_acceptance';
export const APP_URL = 'http://127.0.0.1:3158';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIRECTORY = path.join(ROOT, '.tmp-agent-parity-acceptance');
const APP = path.join(DIRECTORY, 'app');
const DATA = path.join(DIRECTORY, 'pgdata');
const MARKER = path.join(DIRECTORY, 'owner.json');
export function assertInvocation(args) {
  if (args.length && !(args.length === 1 && args[0] === '--guard-only')) throw Error('Usage: node scripts/agent-parity-acceptance.mjs [--guard-only]');
}
export function assertOwner(marker, directory = DIRECTORY) {
  if (marker?.kind !== 'koru-agent-parity-v1' || marker.directory !== directory || marker.databaseUrl !== DATABASE_URL || marker.appUrl !== APP_URL) throw Error('Refusing non-owned acceptance environment');
}
export function cleanEnvironment(directory = DIRECTORY, source = process.env) {
  const env = {};
  for (const key of Object.keys(source)) if (['path', 'systemroot', 'windir', 'comspec', 'pathext'].includes(key.toLowerCase())) env[key] = source[key];
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR']) env[key] = path.join(directory, 'runtime');
  return Object.assign(env, { DATABASE_URL, APP_URL, BETTER_AUTH_URL: APP_URL, NEXT_PUBLIC_APP_URL: APP_URL,
    BETTER_AUTH_SECRET: 'Parity-Acceptance-Synthetic-Only-2026-Not-Production', NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development',
    PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(ROOT, 'agent-python', 'src'),
    PLAYWRIGHT_BROWSERS_PATH: path.join(ROOT, '.tmp-agent-e2e', 'browser-cache'),
  });
}
export function shouldStage(name, symlink) {
  return !symlink && !/^\.env/i.test(name) && !/secret|credential|\.pem$|\.key$/i.test(name) && !['.git', 'node_modules', '.next'].includes(name);
}
export function baselineSchema(schema) {
  let count = 0;
  const result = schema.replace(/^model (AgentSettings|AgentKnowledge|AgentKnowledgeRevision|AgentIdentityState|AgentIdentityPublication) \{[^}]*\}\r?\n/gm, () => { count++; return ''; });
  if (count !== 5) throw Error('Expected exactly five agent models');
  return result;
}
async function exists(target) {
  try { await fs.lstat(target); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
export async function owned() {
  // All child entrypoints refuse redirects and adoption before loading dependencies.
  for (const target of [DIRECTORY, DATA, APP, MARKER]) if ((await fs.lstat(target)).isSymbolicLink()) throw Error('Refusing redirected acceptance path');
  assertOwner(JSON.parse(await fs.readFile(MARKER, 'utf8')));
  if (process.env.DATABASE_URL !== DATABASE_URL || process.env.APP_URL !== APP_URL) throw Error('Refusing unsanitized child environment');
}
async function freePort(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(Error(`Refusing occupied loopback port ${port}`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
async function copySafe(source, destination) {
  const stat = await fs.lstat(source);
  if (!shouldStage(path.basename(source), stat.isSymbolicLink())) return;
  if (stat.isDirectory()) {
    await fs.mkdir(destination);
    for (const entry of await fs.readdir(source)) await copySafe(path.join(source, entry), path.join(destination, entry));
  } else if (stat.isFile()) await fs.copyFile(source, destination, 1);
}
async function verifyCluster() {
  assertOwner(JSON.parse(await fs.readFile(MARKER, 'utf8')));
  if ((await fs.lstat(DATA)).isSymbolicLink()) throw Error('Refusing redirected cluster');
  const pid = (await fs.readFile(path.join(DATA, 'postmaster.pid'), 'utf8')).split(/\r?\n/);
  if (path.resolve(pid[1]) !== DATA || pid[3] !== '55558' || pid[5] !== '127.0.0.1') throw Error('Refusing unexpected running cluster');
}
async function serve() {
  await owned();
  const { default: next } = await import(pathToFileURL(path.join(ROOT, 'node_modules/next/dist/server/next.js')).href);
  const { createServer } = await import('node:http');
  const app = next({ dev: true, dir: APP, hostname: '127.0.0.1', port: 3158, turbopack: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  server.listen(3158, '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    server.close();
    void app.close().finally(() => process.exit(0));
  });
}
async function main() {
  assertInvocation(process.argv.slice(2));
  if (process.argv[2] === '--guard-only') { console.log('PASS: fixed targets; no filesystem writes, dependency loads or network'); return; }
  if (await exists(DIRECTORY)) throw Error('Refusing existing .tmp-agent-parity-acceptance; no resume, overwrite or reuse');
  await freePort(55558); await freePort(3158);
  // Exclusive mkdir is also the one-attempt lock. Never remove artifacts on failure.
  await fs.mkdir(DIRECTORY);
  await fs.mkdir(path.join(DIRECTORY, 'runtime'));
  await fs.writeFile(MARKER, JSON.stringify({ kind: 'koru-agent-parity-v1', directory: DIRECTORY, databaseUrl: DATABASE_URL, appUrl: APP_URL }), { flag: 'wx' });
  const start = Date.now();
  const deadline = start + 14 * 60_000; // one minute reserved for cleanup
  const evidence = { status: 'running', databaseUrl: DATABASE_URL, appUrl: APP_URL, commands: [], probes: {}, cleanup: {} };
  let server;
  let clusterAttempted = false;
  let sequence = 0;
  function run(binary, args, { input, cwd = DIRECTORY, timeout = 120_000, cleanup = false, allowFailure = false } = {}) {
    const remaining = (cleanup ? start + 15 * 60_000 : deadline) - Date.now();
    if (remaining <= 0) throw Error('Acceptance total deadline exceeded');
    const prefix = `${++sequence}-${path.basename(binary).replace(/[^\w.-]/g, '_')}`;
    const stdout = path.join(DIRECTORY, `${prefix}.stdout.log`), stderr = path.join(DIRECTORY, `${prefix}.stderr.log`);
    const handles = [openSync(stdout, 'wx'), openSync(stderr, 'wx')];
    let result;
    try { result = spawnSync(binary, args, { cwd, env: cleanEnvironment(), input, encoding: 'utf8', timeout: Math.min(timeout, remaining), windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', ...handles] }); }
    finally { handles.forEach(closeSync); }
    const item = { binary, args, status: result.status, signal: result.signal, error: result.error?.message, stdout, stderr };
    evidence.commands.push(item);
    appendFileSync(path.join(DIRECTORY, 'commands.jsonl'), JSON.stringify(item) + '\n');
    if ((result.error || result.status !== 0) && !allowFailure) throw Error(`${prefix} failed: exit=${result.status} error=${result.error?.code ?? 'see log'}`);
    return { ...result, stdoutPath: stdout };
  }
  async function sql(text) {
    await verifyCluster();
    const expected = DATA.replaceAll('\\', '/').replaceAll("'", "''");
    const guard = `DO $$ BEGIN IF replace(current_setting('data_directory'), chr(92), '/') <> '${expected}' OR current_setting('port') <> '55558' OR current_setting('listen_addresses') <> '127.0.0.1' OR current_user <> 'agent_parity_acceptance' OR current_database() <> 'agent_parity_acceptance' THEN RAISE EXCEPTION 'Refusing non-owned DB'; END IF; END $$;\n`;
    run('psql', ['-X', '--no-password', '--dbname', DATABASE_URL, '--set', 'ON_ERROR_STOP=1', '--single-transaction'], { input: guard + text });
  }
  try {
    for (const target of ['node_modules/prisma/build/index.js', 'node_modules/next/dist/server/next.js', '.tmp-agent-e2e/browser/node_modules/playwright/package.json', 'agent-python/.venv/' + (process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')]) {
      if (!(await exists(path.join(ROOT, target)))) throw Error(`Missing prerequisite: ${target}`);
    }
    for (const binary of ['initdb', 'pg_ctl', 'createdb', 'psql']) run(binary, ['--version'], { timeout: 10_000 });
    await fs.mkdir(APP);
    for (const name of ['src', 'public', 'config', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs']) {
      if (await exists(path.join(ROOT, name))) await copySafe(path.join(ROOT, name), path.join(APP, name));
    }
    // Sole intentional dependency junction. Never run generate/install in either tree.
    await fs.symlink(path.join(ROOT, 'node_modules'), path.join(APP, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const baseline = path.join(DIRECTORY, 'baseline.prisma');
    await fs.writeFile(baseline, baselineSchema(await fs.readFile(path.join(ROOT, 'prisma/schema.prisma'), 'utf8')), { flag: 'wx' });
    const config = path.join(DIRECTORY, 'prisma.config.ts');
    await fs.writeFile(config, 'export default { schema: "./baseline.prisma" };\n', { flag: 'wx' });
    run(process.execPath, [path.join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', baseline, '--script', '--output', path.join(DIRECTORY, 'baseline.sql'), '--config', config]);
    const baselineSQL = await fs.readFile(path.join(DIRECTORY, 'baseline.sql'), 'utf8');
    if (!baselineSQL.includes('CREATE TABLE "user"') || /CREATE TABLE "Agent/.test(baselineSQL)) throw Error('Unexpected baseline SQL');
    run('initdb', ['-D', DATA, '-U', 'agent_parity_acceptance', '--auth-local=reject', '--auth-host=reject', '--encoding=UTF8', '--locale=C']);
    await fs.writeFile(path.join(DATA, 'pg_hba.conf'), 'host all agent_parity_acceptance 127.0.0.1/32 trust\nhost all all 0.0.0.0/0 reject\nhost all all ::0/0 reject\n');
    clusterAttempted = true;
    run('pg_ctl', ['-D', DATA, '-l', path.join(DIRECTORY, 'postgres.log'), '-o', '-h 127.0.0.1 -p 55558', '-w', '-t', '30', 'start'], { timeout: 40_000 });
    await verifyCluster();
    run('createdb', ['--no-password', '--maintenance-db', DATABASE_URL.replace(/\/agent_parity_acceptance$/, '/postgres'), '--owner', 'agent_parity_acceptance', 'agent_parity_acceptance']);
    let migrations = '';
    for (const name of ['20261201090000_agent_foundation', '20261217130000_agent_identity_publications']) {
      const text = await fs.readFile(path.join(ROOT, 'prisma/migrations', name, 'migration.sql'), 'utf8');
      await fs.writeFile(path.join(DIRECTORY, `${name}.sql`), text, { flag: 'wx' }); migrations += '\n' + text;
    }
    const hashResult = run(process.execPath, ['--input-type=module', '-e', "import {hashPassword} from 'better-auth/crypto'; console.log(await hashPassword('Parity-Synthetic-Only-2026!'));"], { cwd: APP });
    const hash = (await fs.readFile(hashResult.stdoutPath, 'utf8')).trim();
    if (!/^[a-f0-9]+:[a-f0-9]+$/i.test(hash)) throw Error('Unexpected synthetic hash format');
    await sql(baselineSQL + migrations + `\nINSERT INTO "user" (id,name,email,role,"emailVerified","createdAt","updatedAt") VALUES
('parity-admin','Parity Admin','parity-admin@example.test','ADMIN',true,now(),now()),
('parity-other','Parity Other','parity-other@example.test','ADMIN',true,now(),now()),
('parity-parent','Parity Parent','parity-parent@example.test','PARENT',true,now(),now());
INSERT INTO "account" (id,"accountId","providerId","userId",password,"createdAt","updatedAt") SELECT id,id,'credential',id,'${hash}',now(),now() FROM "user";
INSERT INTO "AgentSettings" (id,enabled,model,instructions,version) VALUES ('default',true,'gpt-4.1-mini','Synthetic legacy instructions',1);`);
    const dbResult = run(process.execPath, [path.join(ROOT, 'tests/agent-parity-database.mjs')], { timeout: 120_000, allowFailure: true });
    evidence.probes.database = dbResult.status === 0 ? 'passed' : 'failed; inspect database.json and logs';
    const handles = ['app.stdout.log', 'app.stderr.log'].map(name => openSync(path.join(DIRECTORY, name), 'wx'));
    try { server = spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve-owned'], { cwd: APP, env: cleanEnvironment(), stdio: ['ignore', ...handles], windowsHide: true }); }
    finally { handles.forEach(closeSync); }
    server.on('error', error => { evidence.serverError = error.message; });
    // A bounded readiness wait is not a setup retry: only TCP readiness, no mutations.
    const readyUntil = Math.min(deadline, Date.now() + 90_000);
    let ready = false;
    while (Date.now() < readyUntil && server.exitCode === null && !evidence.serverError) {
      ready = await new Promise(resolve => { const s = net.connect(3158, '127.0.0.1'); s.setTimeout(500); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); s.once('timeout', () => { s.destroy(); resolve(false); }); });
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!ready) throw Error('Application failed its single startup readiness deadline; see app.stderr.log');
    if (deadline - Date.now() < 420_000) throw Error('Insufficient remaining budget for the bounded browser probe and its cleanup');
    const browserResult = run(process.execPath, [path.join(ROOT, 'tests/agent-parity-browser.mjs')], { timeout: 420_000, allowFailure: true });
    evidence.probes.browser = browserResult.status === 0 ? 'passed' : 'failed; inspect browser.json and logs';
    if (browserResult.status === 0) {
      const python = path.join(ROOT, 'agent-python/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      const result = run(python, ['-B', path.join(ROOT, 'agent-python/tests/parity_acceptance_probe.py'), path.join(DIRECTORY, 'wire.json')], { timeout: 60_000, allowFailure: true });
      evidence.probes.python = result.status === 0 ? 'passed' : 'failed; inspect Python logs';
    } else evidence.probes.python = 'not run: authenticated wire evidence unavailable';
    evidence.status = Object.values(evidence.probes).every(value => value === 'passed') ? 'passed' : 'failed';
  } catch (error) { evidence.status = 'failed'; evidence.failure = error.message; }
  finally {
    if (server) {
      // Custom Next server runs in this exact child, not a process-name/tree kill.
      try {
        if (server.exitCode === null && !evidence.serverError) {
          const exited = new Promise(resolve => server.once('exit', resolve));
          server.kill('SIGTERM');
          await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
          if (server.exitCode === null) server.kill('SIGKILL');
          await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
        }
        evidence.cleanup.application = server.exitCode !== null || server.signalCode !== null;
        if (!evidence.cleanup.application) throw Error('Owned application child did not exit');
      } catch (error) { evidence.cleanup.application = error.message; evidence.status = 'failed'; }
    }
    if (clusterAttempted) {
      try { await verifyCluster(); run('pg_ctl', ['-D', DATA, '-w', '-t', '30', '-m', 'fast', 'stop'], { timeout: 40_000, cleanup: true }); evidence.cleanup.database = true; }
      catch (error) { evidence.cleanup.database = error.message; evidence.status = 'failed'; }
    }
    evidence.elapsedMs = Date.now() - start;
    await fs.writeFile(path.join(DIRECTORY, 'acceptance.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
    if (evidence.status !== 'passed') process.exitCode = 1;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Private serve entrypoint has an independent ownership/environment check.
  (process.argv.length === 3 && process.argv[2] === '--serve-owned' ? serve() : main()).catch(error => { console.error(error.message); process.exitCode = 1; });
}
