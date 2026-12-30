import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsappCloudSender, WhatsappSendError } from '../src/modules/whatsapp/cloud-api.ts';
const config = { accessToken: 'secret-token', phoneNumberId: '12345', apiVersion: 'v27.0' };
const message = { to: '5491112345678', text: 'Hello', replyTo: 'wamid.original' };
test('sends one individual text to fixed Graph origin with bounded transport', async () => {
  let calls = 0;
  const send = createWhatsappCloudSender(config, async (url, init) => {
    calls++;
    assert.equal(url, 'https://graph.facebook.com/v27.0/12345/messages');
    assert.equal(init.redirect, 'error'); assert.equal(init.method, 'POST');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.Authorization, 'Bearer secret-token');
    assert.deepEqual(JSON.parse(init.body), { messaging_product: 'whatsapp', recipient_type: 'individual', to: message.to, type: 'text', text: { body: 'Hello', preview_url: false }, context: { message_id: 'wamid.original' } });
    return Response.json({ messages: [{ id: 'wamid.sent' }] });
  });
  assert.deepEqual(await send(message), { id: 'wamid.sent' }); assert.equal(calls, 1);
});
test('rejects invalid config and inputs without sending', async () => {
  let calls = 0; const fetcher = async () => { calls++; throw Error('unexpected'); };
  for (const patch of [{ accessToken: '' }, { accessToken: 'bad\nkey' }, { phoneNumberId: '../x' }, { apiVersion: 'v27.0/evil' }, { apiVersion: 'https://evil' }]) {
    assert.throws(() => createWhatsappCloudSender({ ...config, ...patch }, fetcher), WhatsappSendError);
  }
  const send = createWhatsappCloudSender(config, fetcher);
  for (const patch of [{ to: '+5491112345678' }, { to: 'abc' }, { to: '1' }, { text: '' }, { text: 'a'.repeat(4097) }, { replyTo: 'x\n' }]) {
    await assert.rejects(send({ ...message, ...patch }), e => e instanceof WhatsappSendError && e.retrySafe === true && !e.message.includes('secret-token'));
  }
  assert.equal(calls, 0);
});
for (const [label, fetcher, retrySafe] of [
  ['definitive rejection', async () => new Response('secret-token provider body', { status: 400 }), true],
  ['rate limit', async () => new Response('', { status: 429 }), true],
  ['server failure', async () => new Response('secret-token', { status: 500 }), false],
  ['redirect status', async () => new Response('', { status: 302 }), false],
  ['unexpected status', async () => new Response('', { status: 201 }), false],
  ['network failure', async () => { throw Error('secret-token'); }, false],
  ['timeout', async () => { throw new DOMException('secret-token', 'TimeoutError'); }, false],
  ['malformed success', async () => Response.json({ messages: [] }), false],
  ['invalid JSON', async () => new Response('secret-token'), false],
  ['oversized result', async () => new Response('x'.repeat(65537)), false],
]) test(label + ' is sanitized and never retried', async () => {
  let calls = 0;
  await assert.rejects(createWhatsappCloudSender(config, async (...args) => { calls++; return fetcher(...args); })(message), e => e instanceof WhatsappSendError && e.retrySafe === retrySafe && typeof e.code === 'string' && !String(e).includes('secret-token'));
  assert.equal(calls, 1);
});
test('preserves sends without optional reply context', async () => {
  const send = createWhatsappCloudSender(config, async (_url, init) => { assert.equal(JSON.parse(init.body).context, undefined); return Response.json({ messages: [{ id: 'ok' }] }); });
  assert.deepEqual(await send({ to: message.to, text: 'Hi' }), { id: 'ok' });
});
