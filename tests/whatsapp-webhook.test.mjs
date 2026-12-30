import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createWhatsappWebhookHandlers } from '../src/modules/whatsapp/webhook.ts';

const config = { verifyToken: 'synthetic-verify-token', appSecret: 'synthetic-app-secret' };
const handlers = createWhatsappWebhookHandlers(() => config);
const url = 'https://example.test/api/whatsapp/webhook';
const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
const sign = (text) => 'sha256=' + createHmac('sha256', config.appSecret).update(text).digest('hex');
const post = (text = body, signature = sign(text), headers = {}) => new Request(url, {
  method: 'POST', body: text, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature, ...headers },
});
async function expectResponse(response, status, text) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), text);
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

test('GET returns the exact challenge only for the configured subscription token', async () => {
  await expectResponse(await handlers.GET(new Request(url + '?hub.mode=subscribe&hub.verify_token=synthetic-verify-token&hub.challenge=001234')), 200, '001234');
  for (const query of [
    '?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1',
    '?hub.mode=unsubscribe&hub.verify_token=synthetic-verify-token&hub.challenge=1',
    '?hub.mode=subscribe&hub.verify_token=synthetic-verify-token',
    '?hub.mode=subscribe&hub.verify_token=synthetic-verify-token&hub.challenge=',
    '?hub.mode=subscribe&hub.verify_token=synthetic-verify-token&hub.challenge=1&hub.challenge=2',
  ]) await expectResponse(await handlers.GET(new Request(url + query)), 403, 'Forbidden');
});

test('missing configuration fails closed without revealing secrets', async () => {
  const unconfigured = createWhatsappWebhookHandlers(() => ({}));
  await expectResponse(await unconfigured.GET(new Request(url + '?hub.mode=subscribe&hub.verify_token=&hub.challenge=1')), 503, 'Webhook is not configured');
  await expectResponse(await unconfigured.POST(post()), 503, 'Webhook is not configured');
});

test('POST rejects missing, malformed, wrong and tampered signatures', async () => {
  for (const signature of ['', 'sha1=abc', 'sha256=abcd', 'sha256=' + 'g'.repeat(64), 'sha256=' + '0'.repeat(64)]) {
    await expectResponse(await handlers.POST(post(body, signature)), 401, 'Invalid signature');
  }
  await expectResponse(await handlers.POST(post(body + ' ', sign(body))), 401, 'Invalid signature');
});

test('POST validates signed JSON and the WhatsApp envelope', async () => {
  for (const text of ['{', 'null', '[]', '{}', JSON.stringify({ object: 'other', entry: [] }), JSON.stringify({ object: 'whatsapp_business_account', entry: {} })]) {
    await expectResponse(await handlers.POST(post(text)), 400, 'Invalid payload');
  }
  await expectResponse(await handlers.POST(post(body, sign(body), { 'content-type': 'text/plain' })), 415, 'Unsupported media type');
});

test('POST bounds the raw body even without an honest Content-Length', async () => {
  const large = ' '.repeat(1024 * 1024 + 1);
  await expectResponse(await handlers.POST(post(large)), 413, 'Payload too large');
  await expectResponse(await handlers.POST(post(body, sign(body), { 'content-length': String(1024 * 1024 + 1) })), 413, 'Payload too large');
});

test('valid signed events are not falsely acknowledged before durable processing exists', async () => {
  await expectResponse(await handlers.POST(post()), 503, 'Event processing is not configured');
  await expectResponse(await handlers.POST(post()), 503, 'Event processing is not configured');
});

test('Next route forwards requests and responses, uses Node and reads server secrets', async () => {
  const source = readFileSync(new URL('../src/app/api/whatsapp/webhook/route.ts', import.meta.url), 'utf8');
  const loadedModule = { exports: {} };
  const calls = [];
  let configuration;
  const response = new Response('synthetic');
  const persist = async () => {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    module: loadedModule, exports: loadedModule.exports, process: { env: { WHATSAPP_VERIFY_TOKEN: config.verifyToken, META_APP_SECRET: config.appSecret, WHATSAPP_BUSINESS_ACCOUNT_ID: 'synthetic-waba', WHATSAPP_PHONE_NUMBER_ID: 'synthetic-phone' } },
    require(id) {
      if (id === 'next/server') return { after() {} };
      if (id === '@/modules/whatsapp/processing-server') return { drainWhatsappInbox: async () => 0 };
      if (id === '@/modules/whatsapp/server') return { persistWhatsappInbox: persist };
      assert.equal(id, '@/modules/whatsapp/webhook');
      return { createWhatsappWebhookHandlers(readConfig, store) {
        assert.equal(store, persist);
        configuration = readConfig();
        return { GET(request) { calls.push(request); return response; }, POST(request) { calls.push(request); return response; } };
      } };
    },
  });
  assert.equal(configuration.verifyToken, config.verifyToken);
  assert.equal(configuration.appSecret, config.appSecret);
  assert.equal(configuration.businessAccountId, 'synthetic-waba');
  assert.equal(configuration.phoneNumberId, 'synthetic-phone');
  const request = new Request(url);
  assert.equal(await loadedModule.exports.GET(request), response);
  assert.equal(await loadedModule.exports.POST(request), response);
  assert.deepEqual(calls, [request, request]);
  assert.equal(loadedModule.exports.runtime, 'nodejs');
  assert.equal(loadedModule.exports.dynamic, 'force-dynamic');
});
