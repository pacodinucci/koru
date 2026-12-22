import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { owned, DIRECTORY, ROOT, APP_URL, DATABASE_URL } from '../scripts/agent-parity-acceptance.mjs';
await owned();
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(ROOT, '.tmp-agent-e2e/browser/node_modules/playwright'));
const { Client } = require('pg');
const db = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 15_000 });
const snapshot = async () => (await db.query(`SELECT
  (SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]') FROM "AgentSettings" s) AS settings,
  (SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]') FROM "AgentIdentityState" s) AS state,
  (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY revision), '[]') FROM "AgentIdentityPublication" p) AS history`)).rows[0];
const evidence = { status: 'running', checks: [] };
let browser;
const check = name => evidence.checks.push(name);
const wire = {};
let timer;
try {
  await Promise.race([(async () => {
  await db.connect();
  assert.deepEqual((await db.query('SELECT current_database() AS db, current_user AS role')).rows, [{ db: 'agent_parity_acceptance', role: 'agent_parity_acceptance' }]);
  browser = await chromium.launch({ headless: true, timeout: 30_000, downloadsPath: path.join(DIRECTORY, 'runtime'), tracesDir: path.join(DIRECTORY, 'runtime') });
  const contexts = [];
  async function context() {
    const value = await browser.newContext({ baseURL: APP_URL, serviceWorkers: 'block' });
    contexts.push(value);
    value.setDefaultTimeout(30_000); value.setDefaultNavigationTimeout(90_000);
    await value.route('**/*', route => new URL(route.request().url()).origin === APP_URL ? route.continue() : route.abort('blockedbyclient'));
    return value;
  }
  const admin = await context(), other = await context(), parent = await context(), anonymous = await context();
  async function request(ctx, endpoint, options = {}) {
    const url = new URL(endpoint, APP_URL); assert.equal(url.origin, APP_URL);
    return ctx.request.fetch(url.href, { timeout: 90_000, maxRedirects: 0, maxRetries: 0, ...options });
  }
  async function login(ctx, email) {
    const response = await request(ctx, '/api/auth/sign-in/email', { method: 'POST', headers: { Origin: APP_URL }, data: { email, password: 'Parity-Synthetic-Only-2026!' } });
    assert.equal(response.status(), 200, `Synthetic login: ${email}`);
    assert.ok((await ctx.cookies(APP_URL)).length);
  }
  async function bootstrap(ctx = admin) {
    const response = await request(ctx, '/api/agent/bootstrap');
    assert.equal(response.status(), 200); assert.match(response.headers()['cache-control'], /no-store/);
    const value = await response.json();
    assert.ok(!Object.hasOwn(value, 'draft')); assert.ok(!Object.hasOwn(value, 'draftVersion')); assert.ok(!Object.hasOwn(value, 'history'));
    if (value.published_identity) assert.deepEqual(Object.keys(value.published_identity).sort(), ['fields', 'publication_id', 'revision']);
    return value;
  }
  await login(admin, 'parity-admin@example.test'); await login(other, 'parity-other@example.test'); await login(parent, 'parity-parent@example.test');
  check('Actual Better Auth password login establishes synthetic admin, second-admin and nonadmin sessions');
  for (const [ctx, status, message] of [[anonymous, 401, 'No autenticado'], [parent, 403, 'Acceso denegado']]) {
    const before = await bootstrap(), stored = await snapshot();
    const response = await request(ctx, '/api/agent/bootstrap');
    assert.equal(response.status(), status); assert.deepEqual(await response.json(), { error: message });
    assert.match(response.headers()['cache-control'], /no-store/); assert.deepEqual(await bootstrap(), before);
    assert.deepEqual(await snapshot(), stored);
  }
  check('Authenticated bootstrap rejects anonymous/nonadmin with exact 401/403 errors and no published-state effects');
  const page = await admin.newPage();
  const stale = await admin.newPage();
  const load = async p => { await p.goto(APP_URL + '/dashboard/agent', { waitUntil: 'domcontentloaded' }); await p.getByRole('heading', { name: 'Identidad y publicaciones', exact: true }).waitFor(); };
  const editor = p => p.getByRole('region', { name: 'Identidad del agente', exact: true });
  const status = p => editor(p).getByRole('status');
  const labels = ['Nombre', 'Presentación y función', 'Tono', 'Extensión de respuestas', 'Pautas adicionales'];
  const names = ['name', 'presentation', 'tone', 'response_length', 'additional_guidelines'];
  async function fill(p, fields) { for (let i = 0; i < labels.length; i++) await editor(p).getByLabel(labels[i], { exact: false }).fill(fields[names[i]]); }
  async function localFields(p) { return Object.fromEntries(await Promise.all(labels.map(async (label, i) => [names[i], await editor(p).getByLabel(label, { exact: false }).inputValue()]))); }
  async function act(p, button, message) {
    const pending = p.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/dashboard/agent');
    await editor(p).getByRole('button', { name: button, exact: true }).click();
    const response = await pending; assert.equal(response.status(), 200); await response.finished();
    await status(p).filter({ hasText: message }).waitFor();
    return response.request();
  }
  await load(page); await load(stale);
  const initial = await bootstrap();
  assert.ok(initial.published_identity, 'Database probe must have created immutable publications');
  const a = { name: 'Browser identity A', presentation: 'Synthetic public assistance', tone: 'Warm', response_length: 'Brief', additional_guidelines: 'Only synthetic preferences' };
  const b = { ...a, name: 'Browser saved B' };
  const c = { ...a, name: 'Unsaved local C' };
  await fill(page, a);
  await status(page).filter({ hasText: 'Edición local sin guardar' }).waitFor();
  assert.equal(await editor(page).getByRole('button', { name: 'Publicar borrador guardado', exact: true }).isDisabled(), true);
  assert.deepEqual(await bootstrap(), initial);
  const actionRequest = await act(page, 'Guardar borrador', 'Borrador guardado. No publicado.');
  const capturedHeaders = await actionRequest.allHeaders(), capturedBody = actionRequest.postDataBuffer();
  assert.ok(capturedHeaders['next-action']); assert.ok(capturedBody?.length);
  assert.deepEqual(await bootstrap(), initial, 'Saved draft leaked to bootstrap');
  assert.equal(await editor(page).getByRole('button', { name: 'Publicar borrador guardado', exact: true }).isDisabled(), true, 'Publish must require explicit confirmation');
  check('Browser dirty vs saved draft and confirmation gate; authenticated bootstrap remains published-only');
  await fill(stale, { ...a, name: 'Stale unsaved editor' });
  const beforeConflict = await snapshot();
  await act(stale, 'Guardar borrador', 'Conflicto de versión');
  assert.deepEqual(await snapshot(), beforeConflict);
  assert.equal((await localFields(stale)).name, 'Stale unsaved editor');
  assert.deepEqual(await bootstrap(), initial);
  check('Two real browser tabs produce visible generation conflict and retain losing local editor');
  // Exact captured Server Action bytes exercise independent server authorization.
  for (const [ctx, message] of [[anonymous, 'No autenticado'], [parent, 'Acceso denegado']]) {
    const before = await bootstrap(), stored = await snapshot();
    const headers = { ...capturedHeaders, origin: APP_URL };
    for (const key of ['cookie', 'host', 'connection', 'content-length']) delete headers[key];
    const denied = await request(ctx, '/dashboard/agent', { method: 'POST', headers, data: capturedBody });
    assert.equal(denied.status(), 200); assert.ok((await denied.text()).includes(message), 'Server Action must report exact authorization denial');
    assert.deepEqual(await bootstrap(), before);
    assert.deepEqual(await snapshot(), stored);
  }
  check('Actual captured save Server Action denies unauthenticated/nonadmin replays independently of page visibility');
  await editor(page).getByLabel('Confirmo publicar el borrador guardado', { exact: false }).check();
  await act(page, 'Publicar borrador guardado', 'Publicación vigente actualizada.');
  wire.first = await bootstrap(); assert.deepEqual(wire.first.published_identity.fields, a);
  const firstId = wire.first.published_identity.publication_id;
  await fill(page, b); await act(page, 'Guardar borrador', 'Borrador guardado. No publicado.');
  assert.deepEqual((await bootstrap()).published_identity, wire.first.published_identity);
  await editor(page).getByLabel('Confirmo publicar el borrador guardado', { exact: false }).check();
  await act(page, 'Publicar borrador guardado', 'Publicación vigente actualizada.');
  wire.second = await bootstrap(); assert.deepEqual(wire.second.published_identity.fields, b);
  assert.equal(wire.second.published_identity.revision, wire.first.published_identity.revision + 1);
  await fill(page, { ...b, name: 'Retained saved draft D' });
  await act(page, 'Guardar borrador', 'Borrador guardado. No publicado.');
  await fill(page, c);
  await editor(page).getByLabel('Restaurar publicación', { exact: false }).selectOption(firstId);
  assert.equal(await editor(page).getByRole('button', { name: 'Restaurar como nueva publicación', exact: true }).isDisabled(), true);
  await editor(page).getByLabel('Confirmo crear una nueva publicación', { exact: false }).check();
  await act(page, 'Restaurar como nueva publicación', 'Publicación vigente actualizada.');
  assert.deepEqual(await localFields(page), c, 'Restore destroyed local edits');
  wire.restored = await bootstrap(); assert.deepEqual(wire.restored.published_identity.fields, a);
  assert.notEqual(wire.restored.published_identity.publication_id, firstId);
  assert.equal(wire.restored.published_identity.revision, wire.second.published_identity.revision + 1);
  const reload = await admin.newPage(); await load(reload);
  assert.equal((await localFields(reload)).name, 'Retained saved draft D', 'Restore destroyed saved draft');
  check('Actual confirmed publication and restore append revisions; restore retains saved draft and dirty local editor independently');
  wire.other = await bootstrap(other); assert.equal(wire.other.actor.id, 'parity-other');
  assert.deepEqual(wire.other.published_identity, wire.restored.published_identity);
  // Real configuration form revokes enabled state, without changing pinned publication history.
  await page.locator('input[name="enabled"]').uncheck();
  const settingsResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/dashboard/agent');
  await page.getByRole('button', { name: 'Guardar configuración', exact: true }).click();
  assert.ok((await settingsResponse).status() < 400);
  await page.getByRole('status').filter({ hasText: 'Cambios guardados.' }).waitFor();
  wire.disabled = await bootstrap(); assert.equal(wire.disabled.settings.enabled, false); assert.equal(Object.hasOwn(wire.disabled, 'published_identity'), false);
  const tool = await request(admin, '/api/agent/tools', { method: 'POST', headers: { Origin: APP_URL }, data: { name: 'search_public_posts', arguments: { query: 'synthetic', limit: 1 } } });
  assert.equal(tool.status(), 403); assert.deepEqual(await tool.json(), { error: 'Agente deshabilitado' });
  check('Real admin enablement revocation removes published identity from authenticated bootstrap and blocks real tool dispatch');
  await fs.writeFile(path.join(DIRECTORY, 'wire.json'), JSON.stringify(wire, null, 2));
  await page.screenshot({ path: path.join(DIRECTORY, 'browser.png'), fullPage: true });
  await Promise.all(contexts.map(ctx => ctx.close()));
  evidence.status = 'passed';
  })(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Browser probe six-minute deadline exceeded')), 360_000); })]);
} catch (error) { evidence.status = 'failed'; evidence.failure = `${error.name}: ${error.message}`; }
finally {
  clearTimeout(timer);
  if (browser) await browser.close();
  await db.end();
  await fs.writeFile(path.join(DIRECTORY, 'browser.json'), JSON.stringify(evidence, null, 2));
}
console.log(JSON.stringify(evidence));
if (evidence.status !== 'passed') process.exitCode = 1;
