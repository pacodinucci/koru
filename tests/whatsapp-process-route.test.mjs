import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createWhatsappProcessHandler } from '../src/modules/whatsapp/processing-server.ts';

const request = (authorization) => new Request('https://example.test/api/whatsapp/process', { method: 'POST', headers: authorization === undefined ? {} : { authorization } });
async function responseIs(response, status, body) {
  assert.equal(response.status, status); assert.equal(await response.text(), body);
  assert.equal(response.headers.get('cache-control'), 'no-store');
}
test('POST rejects missing/wrong bearer without effects; missing configuration fails closed', async () => {
  let calls = 0;
  const handler = createWhatsappProcessHandler(() => 'synthetic-cron', async () => { calls++; return 1; });
  for (const value of [undefined, 'Bearer wrong', 'Basic synthetic-cron', 'Bearer synthetic-cron extra', 'Bearer ' + 'x'.repeat(5000)]) {
    await responseIs(await handler(request(value)), 401, 'Unauthorized');
  }
  await responseIs(await createWhatsappProcessHandler(() => undefined, async () => { calls++; return 1; })(request('Bearer synthetic-cron')), 503, 'Processing is not configured');
  for (const value of ['', ' ', 'x'.repeat(1025)]) {
    await responseIs(await createWhatsappProcessHandler(() => value, async () => { calls++; return 1; })(request('Bearer synthetic-cron')), 503, 'Processing is not configured');
  }
  assert.equal(calls, 0);
});
test('authenticated POST waits for bounded drain and reports count without PII', async () => {
  let calls = 0;
  const handler = createWhatsappProcessHandler(() => 'synthetic-cron', async () => { calls++; return 2; });
  await responseIs(await handler(request('Bearer synthetic-cron')), 200, 'Processed: 2');
  assert.equal(calls, 1);
});
test('drain failure returns a sanitized retryable response', async () => {
  const handler = createWhatsappProcessHandler(() => 'synthetic-cron', async () => { throw new Error('private DB detail'); });
  await responseIs(await handler(request('Bearer synthetic-cron')), 503, 'Processing unavailable');
});

test('Next route exposes only protected POST with Node runtime and a bounded execution duration', async () => {
  const source = readFileSync(new URL('../src/app/api/whatsapp/process/route.ts', import.meta.url), 'utf8');
  const loadedModule = { exports: {} };
  let calls = 0;
  const drain = async () => { calls++; return 1; };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    module: loadedModule, exports: loadedModule.exports, process: { env: { CRON_SECRET: 'synthetic-cron' } },
    require(id) {
      assert.equal(id, '@/modules/whatsapp/processing-server');
      return { drainWhatsappInbox: drain, createWhatsappProcessHandler };
    },
  });
  assert.equal(loadedModule.exports.runtime, 'nodejs'); assert.equal(loadedModule.exports.dynamic, 'force-dynamic');
  assert.equal(loadedModule.exports.maxDuration, 30); assert.equal(loadedModule.exports.GET, undefined);
  await responseIs(await loadedModule.exports.POST(request()), 401, 'Unauthorized'); assert.equal(calls, 0);
  await responseIs(await loadedModule.exports.POST(request('Bearer synthetic-cron')), 200, 'Processed: 1'); assert.equal(calls, 1);
});
