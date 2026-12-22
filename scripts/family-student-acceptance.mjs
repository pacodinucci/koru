import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import pg from 'pg';

// Fresh synthetic fixtures only: never load the project's dotenv configuration.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const correction = ['--correction', '--serve-correction'].includes(process.argv[2]);
const DIR = path.join(ROOT, correction ? '.tmp-family-student-e2e-correction' : '.tmp-family-student-e2e');
const APP = path.join(DIR, 'app');
const DATA = path.join(DIR, 'pgdata');
const URL = 'http://127.0.0.1:3163';
const DB = 'postgresql://family_student_test@127.0.0.1:55563/family_student_test';
export const MAINTENANCE_DB = DB.replace(/\/family_student_test$/, '/postgres');
const PASSWORD = 'Family-Student-Synthetic-Only-2026!';
const EMAIL = 'family-student-admin@example.test';
const self = fileURLToPath(import.meta.url);
function environment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (['path', 'systemroot', 'windir', 'comspec', 'pathext'].includes(key.toLowerCase())) env[key] = value;
  }
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR']) env[key] = path.join(DIR, 'runtime');
  return Object.assign(env, {
    DATABASE_URL: DB, APP_URL: URL, BETTER_AUTH_URL: URL, NEXT_PUBLIC_APP_URL: URL,
    BETTER_AUTH_SECRET: 'Family-Student-Synthetic-Auth-Only-Not-Production-2026',
    NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'development',
    PLAYWRIGHT_BROWSERS_PATH: path.join(ROOT, '.tmp-agent-e2e/browser-cache'),
  });
}
async function exists(target) { try { await fs.lstat(target); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
async function owned() {
  for (const target of [DIR, DATA, APP]) assert.equal((await fs.lstat(target)).isSymbolicLink(), false);
  const marker = JSON.parse(await fs.readFile(path.join(DIR, 'owner.json'), 'utf8'));
  assert.deepEqual(marker, { kind: 'koru-family-student-acceptance-v1', directory: DIR, databaseUrl: DB, appUrl: URL });
}
async function verifyCluster() {
  await owned();
  const pid = (await fs.readFile(path.join(DATA, 'postmaster.pid'), 'utf8')).split(/\r?\n/);
  assert.equal(path.resolve(pid[1]), DATA);
  assert.equal(pid[3], '55563');
  assert.equal(pid[5], '127.0.0.1');
}
async function freePort(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer(); server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
async function copySafe(source, destination) {
  const stat = await fs.lstat(source);
  const name = path.basename(source);
  if (stat.isSymbolicLink() || /^\.env/i.test(name) || /secret|credential|\.pem$|\.key$/i.test(name) || ['.git', 'node_modules', '.next'].includes(name)) return;
  if (stat.isDirectory()) {
    await fs.mkdir(destination);
    for (const entry of await fs.readdir(source)) await copySafe(path.join(source, entry), path.join(destination, entry));
  } else if (stat.isFile()) await fs.copyFile(source, destination, 1);
}
async function serve() {
  await owned();
  assert.equal(process.env.DATABASE_URL, DB); assert.equal(process.env.APP_URL, URL);
  const { default: next } = await import(pathToFileURL(path.join(ROOT, 'node_modules/next/dist/server/next.js')).href);
  const { createServer } = await import('node:http');
  const app = next({ dev: true, dir: APP, hostname: '127.0.0.1', port: 3163, turbopack: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  server.listen(3163, '127.0.0.1');
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(); void app.close().finally(() => process.exit(0)); });
}
async function browserProbe(evidence) {
  const { chromium } = await import(pathToFileURL(path.join(ROOT, '.tmp-agent-e2e/browser/node_modules/playwright/index.mjs')).href);
  process.env.PLAYWRIGHT_BROWSERS_PATH = environment().PLAYWRIGHT_BROWSERS_PATH;
  const browser = await chromium.launch({ headless: true });
  const db = new pg.Client({ connectionString: DB, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    const identity = await db.query("SELECT current_database() db, current_user role, current_setting('data_directory') directory");
    assert.equal(identity.rows[0].db, 'family_student_test');
    assert.equal(identity.rows[0].role, 'family_student_test');
    assert.equal(path.resolve(identity.rows[0].directory), DATA);
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.route('**/*', route => new globalThis.URL(route.request().url()).origin === URL ? route.continue() : route.abort());
    const response = await context.request.post(`${URL}/api/auth/sign-in/email`, {
      headers: { origin: URL }, data: { email: EMAIL, password: PASSWORD }, timeout: 120000,
    });
    assert.equal(response.status(), 200, await response.text());
    const page = await context.newPage();
    page.setDefaultTimeout(45000); page.setDefaultNavigationTimeout(120000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const counts = async () => (await db.query('SELECT (SELECT count(*)::int FROM "Student") students, (SELECT count(*)::int FROM "FamilyAccountEntry") entries')).rows[0];
    const initial = await counts();
    assert.equal(initial.students, 0);
    await page.goto(`${URL}/dashboard/families/synthetic-family`);
    const trigger = page.getByRole('button', { name: 'Agregar alumno', exact: true });
    await trigger.click();
    let dialog = page.getByRole('dialog', { name: 'Agregar alumno', exact: true });
    await dialog.waitFor();
    assert.equal(await dialog.locator('input:not([type="hidden"]), select').count(), 2);
    await dialog.getByLabel('Nombre', { exact: true }).fill('   ');
    await dialog.getByLabel('Grupo', { exact: true }).selectOption('synthetic-group');
    await dialog.getByRole('button', { name: 'Guardar alumno', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.deepEqual(await counts(), initial, 'Rejected whitespace name leaves students and ledger unchanged');
    await dialog.getByLabel('Nombre', { exact: true }).fill('Luz');
    await dialog.getByLabel('Grupo', { exact: true }).evaluate(select => {
      select.add(new Option('Invalid synthetic group', 'missing-group')); select.value = 'missing-group';
    });
    await dialog.getByRole('button', { name: 'Guardar alumno', exact: true }).click();
    await page.getByText('El grupo seleccionado no está disponible.', { exact: true }).waitFor();
    assert.deepEqual(await counts(), initial, 'Invalid group leaves students and ledger unchanged');
    await dialog.getByLabel('Grupo', { exact: true }).selectOption('synthetic-group');
    await dialog.getByRole('button', { name: 'Guardar alumno', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const studentLink = page.getByRole('link', { name: 'Luz', exact: true });
    await studentLink.waitFor();
    const rows = (await db.query('SELECT "firstName", "lastName", "birthDate", "familyId", "groupId", "recordStatus" FROM "Student"')).rows;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { firstName: 'Luz', lastName: '', birthDate: null, familyId: 'synthetic-family', groupId: 'synthetic-group', recordStatus: 'DRAFT' });
    assert.deepEqual(await counts(), { students: 1, entries: 0 });
    evidence.probes.desktopAndPersistence = 'passed';
    await page.screenshot({ path: path.join(DIR, 'desktop-family.png'), fullPage: true });
    await studentLink.click();
    await page.getByText('Sin datos', { exact: true }).first().waitFor();
    assert.equal(new globalThis.URL(page.url()).pathname.startsWith('/dashboard/students/'), true);
    evidence.probes.studentDetailMissingDate = 'passed';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${URL}/dashboard/families/synthetic-family`);
    await trigger.click();
    dialog = page.getByRole('dialog', { name: 'Agregar alumno', exact: true });
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert.ok(box && box.x >= -1 && box.x + box.width <= 391 && box.y >= -1 && box.y + box.height <= 845, JSON.stringify(box));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await dialog.getByLabel('Nombre', { exact: true }).fill('Sol');
    await dialog.getByLabel('Grupo', { exact: true }).selectOption('synthetic-group');
    await page.screenshot({ path: path.join(DIR, 'mobile-dialog.png'), fullPage: true });
    await dialog.getByRole('button', { name: 'Guardar alumno', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: 'Sol', exact: true }).waitFor();
    assert.deepEqual(await counts(), { students: 2, entries: 0 });
    assert.equal((await db.query('SELECT count(*)::int count FROM "Student" WHERE "familyId" = $1 AND "groupId" = $2 AND "birthDate" IS NULL AND "lastName" = $3', ['synthetic-family', 'synthetic-group', ''])).rows[0].count, 2);
    assert.deepEqual(errors, []);
    evidence.probes.mobileCreation = 'passed';
    await context.close();
  } finally { await db.end(); await browser.close(); }
}
async function main() {
  if (process.argv.length !== 2 && !(process.argv.length === 3 && process.argv[2] === '--correction')) throw Error('Usage: node scripts/family-student-acceptance.mjs [--correction]');
  assert.equal(await exists(DIR), false, 'Refusing existing fixture directory; no reset or reuse');
  await freePort(55563); await freePort(3163);
  await fs.mkdir(DIR); await fs.mkdir(path.join(DIR, 'runtime')); await fs.mkdir(APP);
  await fs.writeFile(path.join(DIR, 'owner.json'), JSON.stringify({ kind: 'koru-family-student-acceptance-v1', directory: DIR, databaseUrl: DB, appUrl: URL }), { flag: 'wx' });
  const start = Date.now(), deadline = start + 12 * 60000;
  const evidence = { status: 'running', databaseUrl: DB, appUrl: URL, baseline: 'Current schema with required Student.birthDate, then actual nullable migration; not historical migration replay', probes: {}, commands: [], cleanup: {} };
  let server, clusterAttempted = false;
  function run(binary, args, { input, cwd = DIR, timeout = 120000, cleanup = false } = {}) {
    const remaining = (cleanup ? deadline + 60000 : deadline) - Date.now();
    if (remaining <= 0) throw Error('Acceptance deadline exceeded');
    const prefix = `${evidence.commands.length + 1}-${path.basename(binary).replace(/[^\w.-]/g, '_')}`;
    const stdout = path.join(DIR, `${prefix}.stdout.log`), stderr = path.join(DIR, `${prefix}.stderr.log`);
    const handles = [openSync(stdout, 'wx'), openSync(stderr, 'wx')];
    let result;
    try { result = spawnSync(binary, args, { cwd, env: environment(), input, encoding: 'utf8', timeout: Math.min(timeout, remaining), windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', ...handles] }); }
    finally { handles.forEach(closeSync); }
    evidence.commands.push({ binary, args, exitCode: result.status, error: result.error?.message, stdout, stderr });
    if (result.error || result.status !== 0) throw Error(`${prefix} failed: ${result.error?.message ?? result.status}; see logs`);
    return stdout;
  }
  try {
    await fs.access(path.join(ROOT, '.tmp-agent-e2e/browser/node_modules/playwright/index.mjs'));
    for (const binary of ['initdb', 'pg_ctl', 'createdb', 'psql']) run(binary, ['--version'], { timeout: 10000 });
    for (const name of ['src', 'public', 'config', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs']) {
      if (await exists(path.join(ROOT, name))) await copySafe(path.join(ROOT, name), path.join(APP, name));
    }
    await fs.symlink(path.join(ROOT, 'node_modules'), path.join(APP, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const schema = await fs.readFile(path.join(ROOT, 'prisma/schema.prisma'), 'utf8');
    const baseline = schema.replace(/(model Student \{[\s\S]*?birthDate\s+)DateTime\?/, '$1DateTime');
    assert.notEqual(baseline, schema, 'Expected nullable birthdate in current schema');
    await fs.writeFile(path.join(DIR, 'baseline.prisma'), baseline, { flag: 'wx' });
    await fs.writeFile(path.join(DIR, 'prisma.config.ts'), 'export default { schema: "./baseline.prisma" };\n', { flag: 'wx' });
    run(process.execPath, [path.join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', path.join(DIR, 'baseline.prisma'), '--script', '--output', path.join(DIR, 'baseline.sql'), '--config', path.join(DIR, 'prisma.config.ts')]);
    run('initdb', ['-D', DATA, '-U', 'family_student_test', '--auth-local=reject', '--auth-host=reject', '--encoding=UTF8', '--locale=C']);
    await fs.writeFile(path.join(DATA, 'pg_hba.conf'), 'host all family_student_test 127.0.0.1/32 trust\nhost all all 0.0.0.0/0 reject\nhost all all ::0/0 reject\n');
    clusterAttempted = true;
    run('pg_ctl', ['-D', DATA, '-l', path.join(DIR, 'postgres.log'), '-o', '-h 127.0.0.1 -p 55563', '-w', '-t', '30', 'start'], { timeout: 40000 });
    await verifyCluster();
    run('createdb', ['--no-password', '--maintenance-db', MAINTENANCE_DB, '--owner', 'family_student_test', 'family_student_test']);
    const client = new pg.Client({ connectionString: DB, connectionTimeoutMillis: 3000 });
    await client.connect();
    try {
      assert.equal(path.resolve((await client.query("SELECT current_setting('data_directory') directory")).rows[0].directory), DATA);
      await client.query(await fs.readFile(path.join(DIR, 'baseline.sql'), 'utf8'));
      assert.equal((await client.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='Student' AND column_name='birthDate'")).rows[0].is_nullable, 'NO');
      await client.query(await fs.readFile(path.join(ROOT, 'prisma/migrations/20260902120000_student_birth_date_optional/migration.sql'), 'utf8'));
      assert.equal((await client.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='Student' AND column_name='birthDate'")).rows[0].is_nullable, 'YES');
      evidence.probes.migration = 'passed';
      const hashLog = run(process.execPath, ['--input-type=module', '-e', `import {hashPassword} from 'better-auth/crypto'; console.log(await hashPassword('${PASSWORD}'));`], { cwd: APP });
      const hash = (await fs.readFile(hashLog, 'utf8')).trim();
      assert.match(hash, /^[a-f0-9]+:[a-f0-9]+$/i);
      await client.query(`INSERT INTO "user" (id,name,email,role,"emailVerified","createdAt","updatedAt") VALUES ('synthetic-admin','Synthetic Admin',$1,'ADMIN',true,now(),now())`, [EMAIL]);
      await client.query(`INSERT INTO account (id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES ('synthetic-account','synthetic-admin','credential','synthetic-admin',$1,now(),now())`, [hash]);
      await client.query(`INSERT INTO "Family" (id,name,"updatedAt") VALUES ('synthetic-family','Synthetic Family',now())`);
      await client.query(`INSERT INTO "StudentGroup" (id,name,slug,"ageRange","updatedAt") VALUES ('synthetic-group','Synthetic Group','synthetic-group','Synthetic only',now())`);
    } finally { await client.end(); }
    const handles = ['app.stdout.log', 'app.stderr.log'].map(name => openSync(path.join(DIR, name), 'wx'));
    try { server = spawn(process.execPath, [self, correction ? '--serve-correction' : '--serve-owned'], { cwd: APP, env: environment(), stdio: ['ignore', ...handles], windowsHide: true }); }
    finally { handles.forEach(closeSync); }
    server.on('error', e => { evidence.serverError = e.message; });
    const readyUntil = Math.min(deadline, Date.now() + 120000);
    let ready = false;
    while (Date.now() < readyUntil && server.exitCode === null && !evidence.serverError) {
      ready = await new Promise(resolve => { const s = net.connect(3163, '127.0.0.1'); s.setTimeout(500); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); s.once('timeout', () => { s.destroy(); resolve(false); }); });
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(ready, 'Isolated app failed startup readiness deadline');
    process.env.PLAYWRIGHT_BROWSERS_PATH = environment().PLAYWRIGHT_BROWSERS_PATH;
    await browserProbe(evidence);
    evidence.status = 'passed';
  } catch (e) { evidence.status = 'failed'; evidence.failure = e.stack; }
  finally {
    if (server) {
      if (server.exitCode === null && !evidence.serverError) {
        const exited = new Promise(resolve => server.once('exit', resolve));
        server.kill('SIGTERM'); await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
        if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
      }
      evidence.cleanup.application = server.exitCode !== null || server.signalCode !== null;
    }
    if (clusterAttempted) {
      try { await verifyCluster(); run('pg_ctl', ['-D', DATA, '-w', '-t', '30', '-m', 'fast', 'stop'], { timeout: 40000, cleanup: true }); evidence.cleanup.database = true; }
      catch (e) { evidence.cleanup.database = e.message; evidence.status = 'failed'; }
    }
    evidence.elapsedMs = Date.now() - start;
    await fs.writeFile(path.join(DIR, 'acceptance.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
    if (evidence.status !== 'passed') process.exitCode = 1;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  (process.argv.length === 3 && ['--serve-owned', '--serve-correction'].includes(process.argv[2]) ? serve() : main()).catch(e => { console.error(e); process.exitCode = 1; });
}
