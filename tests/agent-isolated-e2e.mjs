import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Validate before dependency loads, filesystem writes, browser launch or network.
const ORIGIN = 'http://127.0.0.1:3157';
const DATABASE = 'postgresql://agent_test@127.0.0.1:55557/agent_e2e';
const args = process.argv.slice(2);
let origin = ORIGIN;
let database = DATABASE;
let guardOnly = false;
try {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--origin') origin = args[++i];
    else if (args[i] === '--database-url') database = args[++i];
    else if (args[i] === '--guard-only') guardOnly = true;
    else throw new Error('Unknown argument');
  }
  assert.equal(origin, ORIGIN, 'Refusing non-isolated origin');
  assert.equal(database, DATABASE, 'Refusing non-isolated database');
} catch {
  console.error('REFUSED: only http://127.0.0.1:3157 and postgresql://agent_test@127.0.0.1:55557/agent_e2e are allowed');
  process.exit(1);
}
if (guardOnly) {
  console.log('PASS: exact isolated targets; no dependencies, filesystem writes or network used');
  process.exit(0);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const evidenceDir = path.join(root, '.tmp-agent-e2e/evidence');
const require = createRequire(import.meta.url);
const started = Date.now();
const evidence = { status: 'running', checks: [], elapsedMs: 0 };
let browser;
let db;
let page;
let deadline;
const check = name => evidence.checks.push(name);
const save = async () => {
  evidence.elapsedMs = Date.now() - started;
  await writeFile(path.join(evidenceDir, 'acceptance.json'), JSON.stringify(evidence, null, 2) + '\n');
};
const localURL = pathname => {
  const url = new URL(pathname, ORIGIN);
  assert.equal(url.origin, ORIGIN, 'Request escaped isolated origin');
  return url.href;
};
const exactKeys = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const TIMEOUT = 120_000;

async function run() {
  await mkdir(evidenceDir, { recursive: true });
  // Inherited DATABASE_URL, .env and model/provider settings are never consulted.
  const cache = path.join(root, '.tmp-agent-e2e/browser-cache');
  const temp = path.join(cache, 'tmp');
  await mkdir(temp, { recursive: true });
  // Remove inherited provider/PG/npm settings without reading their values.
  const allowedEnv = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT']);
  for (const key of Object.keys(process.env)) if (!allowedEnv.has(key.toUpperCase())) delete process.env[key];
  Object.assign(process.env, { PLAYWRIGHT_BROWSERS_PATH: cache, TEMP: temp, TMP: temp, TMPDIR: temp, HOME: cache, USERPROFILE: cache, APPDATA: cache, LOCALAPPDATA: cache });
  const { chromium } = require(path.join(root, '.tmp-agent-e2e/browser/node_modules/playwright'));
  const { Client } = require('pg');
  db = new Client({ connectionString: DATABASE, connectionTimeoutMillis: 15_000, query_timeout: 30_000, statement_timeout: 30_000 });
  await db.connect();
  const identity = await db.query('SELECT current_database() AS name, current_user AS role');
  assert.deepEqual(identity.rows, [{ name: 'agent_e2e', role: 'agent_test' }]);
  browser = await chromium.launch({ headless: true, timeout: TIMEOUT });
  const admin = await browser.newContext({ baseURL: ORIGIN });
  const parent = await browser.newContext({ baseURL: ORIGIN });
  const anonymous = await browser.newContext({ baseURL: ORIGIN });
  for (const context of [admin, parent, anonymous]) {
    context.setDefaultTimeout(TIMEOUT);
    context.setDefaultNavigationTimeout(TIMEOUT);
    // No browser traffic to providers, CDNs or any other application.
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === ORIGIN ? route.continue() : route.abort('blockedbyclient');
    });
  }
  const request = async (context, pathname, options = {}) => context.request.fetch(localURL(pathname), {
    timeout: TIMEOUT, maxRedirects: 0, maxRetries: 0, ...options,
  });
  const snapshot = async () => {
    // All rows here belong to the disposable synthetic database. Includes immutable
    // revisions and version counters, not merely the currently published corpus.
    const result = await db.query(`SELECT
      (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id), '[]') FROM "AgentSettings" s) AS settings,
      (SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY k.id), '[]') FROM "AgentKnowledge" k) AS knowledge,
      (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r."knowledgeId", r.revision), '[]') FROM "AgentKnowledgeRevision" r) AS revisions,
      (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id), '[]') FROM "BlogPost" p) AS posts`);
    return result.rows[0];
  };
  const bootstrap = async () => {
    const response = await request(admin, '/api/agent/bootstrap');
    assert.equal(response.status(), 200);
    assert.match(response.headers()['cache-control'], /no-store/);
    return response.json();
  };
  const login = async (context, email) => {
    const response = await request(context, '/api/auth/sign-in/email', {
      method: 'POST', headers: { Origin: ORIGIN },
      data: { email, password: 'Agent-Disposable-Only-2026!' },
    });
    assert.equal(response.status(), 200, 'Synthetic Better Auth login failed');
    assert.ok((await context.cookies(ORIGIN)).length, 'Login did not establish browser cookies');
  };
  await login(admin, 'agent-admin@example.test');
  await login(parent, 'agent-parent@example.test');
  check('Better Auth synthetic admin and parent browser cookies');

  const initial = await bootstrap();
  exactKeys(initial, ['actor', 'settings', 'knowledge']);
  exactKeys(initial.actor, ['id', 'name']);
  exactKeys(initial.settings, ['enabled', 'model', 'instructions', 'version']);
  assert.equal(initial.settings.enabled, true);
  assert.equal(initial.settings.model, 'gpt-4.1-mini');
  assert.equal(initial.settings.version, 1, 'Run against a freshly prepared disposable environment');
  assert.equal(initial.knowledge.length, 1);
  assert.equal(initial.knowledge[0].title, 'Regla sintética');
  assert.equal(initial.knowledge[0].content, 'Atendemos consultas públicas.');
  exactKeys(initial.knowledge[0], ['id', 'revision', 'title', 'content']);
  check('Seeded bootstrap projection, version 1 and approved synthetic rule');

  for (const [context, status, message] of [[anonymous, 401, 'No autenticado'], [parent, 403, 'Acceso denegado']]) {
    for (const endpoint of ['/api/agent/bootstrap', '/api/agent/tools']) {
      const before = await snapshot();
      const response = await request(context, endpoint, endpoint.endsWith('tools') ? {
        method: 'POST', headers: { Origin: ORIGIN }, data: { name: 'search_public_posts', arguments: { query: 'synthetic', limit: 2 } },
      } : {});
      assert.equal(response.status(), status);
      assert.deepEqual(await response.json(), { error: message });
      assert.match(response.headers()['cache-control'], /no-store/);
      assert.deepEqual(await snapshot(), before);
    }
  }
  check('Anonymous 401 and parent 403 on both APIs: exact errors, no record leak or state/counter effects');

  page = await admin.newPage();
  await page.goto(localURL('/dashboard/agent'), { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
  await page.getByRole('heading', { name: 'Administración del agente', exact: true }).waitFor();
  const submit = async (button, name) => {
    const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/dashboard/agent', { timeout: TIMEOUT });
    await button.click({ timeout: TIMEOUT });
    const response = await responsePromise;
    assert.ok(response.status() < 400, `${name}: form submission failed (${response.status()})`);
    await page.getByRole('status').filter({ hasText: 'Cambios guardados.' }).waitFor();
    // Explicitly load server-rendered form values once; never retry a mutation.
    await page.goto(localURL('/dashboard/agent'), { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
    await page.getByRole('heading', { name: 'Administración del agente', exact: true }).waitFor();
  };
  await page.locator('input[name="enabled"]').check();
  await page.locator('select[name="model"]').selectOption('gpt-4.1-mini');
  await page.locator('textarea[name="instructions"]').fill('Solo respuestas sintéticas públicas.');
  await submit(page.getByRole('button', { name: 'Guardar configuración', exact: true }), 'settings');
  const configured = await bootstrap();
  assert.deepEqual(configured.settings, { enabled: true, model: 'gpt-4.1-mini', instructions: 'Solo respuestas sintéticas públicas.', version: 2 });
  check('Actual admin settings form submitted and persisted, version incremented once');

  const title = `Borrador sintético ${randomUUID()}`;
  const content = 'Regla de aceptación: únicamente información pública.';
  const createForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Crear borrador', exact: true }) });
  await createForm.locator('[name="title"]').fill(title);
  await createForm.locator('[name="content"]').fill(content);
  const capture = page.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/dashboard/agent', { timeout: TIMEOUT });
  await submit(page.getByRole('button', { name: 'Crear borrador', exact: true }), 'create');
  const actionRequest = await capture;
  const actionHeaders = await actionRequest.allHeaders();
  const actionBody = actionRequest.postDataBuffer();
  assert.ok(actionBody?.length);
  assert.ok(actionHeaders['next-action'] || actionBody.includes(Buffer.from('$ACTION_')), 'Missing real framework action marker');
  assert.deepEqual((await bootstrap()).knowledge, initial.knowledge, 'Draft must not publish');
  const article = () => page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const id = await article().locator('input[name="id"]').first().inputValue();
  check('Actual create form leaves draft excluded from bootstrap');

  // Replay bytes and real action marker from a successful non-idempotent create.
  // Using create avoids a stale-version conflict masking a missing origin check.
  const beforeReplay = await snapshot();
  const bootstrapBeforeReplay = await bootstrap();
  const replayHeaders = { ...actionHeaders, origin: 'http://wrong-origin.invalid' };
  for (const key of ['host', 'connection', 'content-length', 'cookie']) delete replayHeaders[key];
  const replay = await request(admin, '/dashboard/agent', { method: 'POST', headers: replayHeaders, data: actionBody });
  assert.ok([403, 500].includes(replay.status()), `Wrong-origin Server Action not rejected: ${replay.status()}`);
  assert.deepEqual(await snapshot(), beforeReplay, 'Wrong-origin action changed stored state/counters');
  assert.deepEqual(await bootstrap(), bootstrapBeforeReplay, 'Wrong-origin action changed bootstrap');
  check(`Real Server Action replay with changed Origin rejected (${replay.status()}); all agent rows/counters and bootstrap unchanged`);

  await article().locator('input[name="confirm"]').check();
  await submit(article().getByRole('button', { name: 'Aprobar revisión 1', exact: true }), 'approve');
  const approved = { id, revision: 1, title, content };
  assert.deepEqual((await bootstrap()).knowledge.find(k => k.id === id), approved);
  check('Actual confirmation form approves exact revision 1');
  await article().locator('textarea[name="content"]').fill('Borrador revisión dos, todavía no autorizado.');
  await submit(article().getByRole('button', { name: 'Guardar nueva revisión de borrador', exact: true }), 'edit');
  await article().getByText('Revisión actual: 2 · Aprobada: 1', { exact: false }).waitFor();
  assert.deepEqual((await bootstrap()).knowledge.find(k => k.id === id), approved);
  const history = await db.query('SELECT revision, title, content FROM "AgentKnowledgeRevision" WHERE "knowledgeId" = $1 ORDER BY revision', [id]);
  assert.deepEqual(history.rows, [{ revision: 1, title, content }, { revision: 2, title, content: 'Borrador revisión dos, todavía no autorizado.' }]);
  check('Actual edit form preserves approved prior revision and immutable revision history');
  await submit(article().getByRole('button', { name: 'Revocar publicación', exact: true }), 'revoke');
  assert.deepEqual((await bootstrap()).knowledge, initial.knowledge);
  check('Actual revoke form excludes document without removing seeded rule');
  await page.screenshot({ path: path.join(evidenceDir, 'admin-after-revoke.png'), fullPage: true, timeout: TIMEOUT });

  const token = `agent-e2e-${randomUUID()}`;
  const fixtures = [
    ['public', 'PUBLISHED', 'PUBLIC', '2000-01-01'],
    ['draft', 'DRAFT', 'PUBLIC', '2000-01-01'],
    ['members', 'PUBLISHED', 'MEMBERS', '2000-01-01'],
    ['future', 'PUBLISHED', 'PUBLIC', '2999-01-01'],
  ];
  for (const [suffix, status, visibility, date] of fixtures) {
    const postId = `${token}-${suffix}`;
    await db.query(`INSERT INTO "BlogPost" (id, slug, title, excerpt, content, status, visibility, "publishedAt", "updatedAt")
      VALUES ($1, $1, $2, $3, $4, $5::"BlogPostStatus", $6::"BlogPostVisibility", $7::timestamp, now())`,
    [postId, `${token} ${suffix}`, '<b>Resumen público sintético</b>', 'Contenido privado de proyección: NO EXPONER', status, visibility, date]);
  }
  const validTool = { name: 'search_public_posts', arguments: { query: token, limit: 10 } };
  const tool = await request(admin, '/api/agent/tools', { method: 'POST', headers: { Origin: ORIGIN }, data: validTool });
  assert.equal(tool.status(), 200);
  assert.match(tool.headers()['cache-control'], /no-store/);
  assert.deepEqual(await tool.json(), { status: 'ok', items: [{ id: `${token}-public`, title: `${token} public`, slug: `${token}-public`, excerpt: 'Resumen público sintético' }] });
  check('Public search projects exact safe fields, strips HTML and excludes draft, members and future posts');

  const invalidCases = [
    [JSON.stringify({ ...validTool, extra: true }), ORIGIN, 400, 'Solicitud inválida'],
    [JSON.stringify({ name: 'read_students', arguments: validTool.arguments }), ORIGIN, 400, 'Solicitud inválida'],
    [JSON.stringify({ name: validTool.name, arguments: { ...validTool.arguments, extra: true } }), ORIGIN, 400, 'Solicitud inválida'],
    ...[0, 11, 1.5, '1'].map(limit => [JSON.stringify({ name: validTool.name, arguments: { query: token, limit } }), ORIGIN, 400, 'Solicitud inválida']),
    [JSON.stringify({ name: validTool.name, arguments: { query: ' ', limit: 1 } }), ORIGIN, 400, 'Solicitud inválida'],
    [JSON.stringify({ name: validTool.name, arguments: { query: 'x'.repeat(201), limit: 1 } }), ORIGIN, 400, 'Solicitud inválida'],
    ['{"name":"search_public_posts","name":"search_public_posts","arguments":{"query":"x","limit":1}}', ORIGIN, 400, 'Solicitud inválida'],
    ['{', ORIGIN, 400, 'Solicitud inválida'],
    [' '.repeat(4097), ORIGIN, 413, 'Solicitud demasiado grande'],
    [JSON.stringify(validTool), 'http://wrong-origin.invalid', 403, 'Origen inválido'],
  ];
  for (const [body, requestOrigin, status, message] of invalidCases) {
    const before = await snapshot();
    const response = await request(admin, '/api/agent/tools', { method: 'POST', headers: { Origin: requestOrigin, 'Content-Type': 'application/json' }, data: body });
    assert.equal(response.status(), status);
    assert.deepEqual(await response.json(), { error: message });
    assert.match(response.headers()['cache-control'], /no-store/);
    assert.deepEqual(await snapshot(), before, 'Rejected tool input changed stored state/counters');
  }
  check('Strict tool payload, duplicate keys, query/limit bounds, body size and Origin: exact rejection with no state/counter effects');
  await Promise.all([admin.close(), parent.close(), anonymous.close()]);
}

try {
  // Independent of per-operation deadlines; a stuck compile/query/cleanup cannot hang forever.
  deadline = setTimeout(() => {
    evidence.status = 'failed';
    evidence.failure = 'Overall 10-minute deadline exceeded';
    void save().finally(() => { console.error(evidence.failure); process.exit(1); });
    setTimeout(() => process.exit(1), 2_000);
  }, 600_000);
  await run();
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed';
  // Do not persist requests, cookies, login bodies, database rows or inherited env.
  evidence.failure = `${error.name}: ${error.message}`.slice(0, 1000);
  console.error(evidence.failure);
} finally {
  try { if (browser) await browser.close(); } catch { /* deadline still bounds cleanup */ }
  try { if (db) await db.end(); } catch { /* deadline still bounds cleanup */ }
  try { await mkdir(evidenceDir, { recursive: true }); await save(); } catch { console.error('Could not write acceptance evidence'); evidence.status = 'failed'; }
  clearTimeout(deadline);
}
console.log(JSON.stringify({ status: evidence.status, checks: evidence.checks.length, evidence: '.tmp-agent-e2e/evidence/acceptance.json' }));
process.exit(evidence.status === 'passed' ? 0 : 1);
