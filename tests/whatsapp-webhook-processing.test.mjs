import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function route({ status = 200, fail = false, scheduleFails = false } = {}) {
  const deferred = [];
  let drained = 0;
  const response = new Response('synthetic', { status });
  const loaded = { exports: {} };
  const source = readFileSync(new URL('../src/app/api/whatsapp/webhook/route.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    module: loaded, exports: loaded.exports, process: { env: {} },
    require(id) {
      if (id === 'next/server') return { after(callback) { if (scheduleFails) throw new Error('scheduler unavailable'); deferred.push(callback); } };
      if (id === '@/modules/whatsapp/processing-server') return { async drainWhatsappInbox() { drained++; if (fail) throw new Error('private failure'); return 1; } };
      if (id === '@/modules/whatsapp/server') return { persistWhatsappInbox: async () => {} };
      assert.equal(id, '@/modules/whatsapp/webhook');
      return { createWhatsappWebhookHandlers: () => ({ GET: async () => response, POST: async () => response }) };
    },
  });
  return { handlers: loaded.exports, response, deferred, drained: () => drained };
}

test('committed webhook schedules bounded processing after response, not during receipt', async () => {
  const fixture = route();
  assert.equal(await fixture.handlers.POST(new Request('https://example.test', { method: 'POST' })), fixture.response);
  assert.equal(fixture.deferred.length, 1);
  assert.equal(fixture.drained(), 0);
  await fixture.deferred[0]();
  assert.equal(fixture.drained(), 1);
});

test('verification GET and rejected or uncommitted POST never schedule processing', async () => {
  const get = route();
  assert.equal(await get.handlers.GET(new Request('https://example.test')), get.response);
  assert.equal(get.deferred.length, 0);
  for (const status of [400, 401, 403, 413, 415, 503]) {
    const fixture = route({ status });
    assert.equal(await fixture.handlers.POST(new Request('https://example.test', { method: 'POST' })), fixture.response);
    assert.equal(fixture.deferred.length, 0);
    assert.equal(fixture.drained(), 0);
  }
});

test('post-response failure and scheduling failure preserve the durable acknowledgement', async () => {
  const fixture = route({ fail: true });
  assert.equal(await fixture.handlers.POST(new Request('https://example.test', { method: 'POST' })), fixture.response);
  assert.equal(fixture.deferred.length, 1);
  await assert.doesNotReject(fixture.deferred[0]);
  const unavailable = route({ scheduleFails: true });
  assert.equal(await unavailable.handlers.POST(new Request('https://example.test', { method: 'POST' })), unavailable.response);
  assert.equal(unavailable.drained(), 0);
});
