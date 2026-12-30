import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatsappConsumer } from '../src/modules/whatsapp/consumer.ts';
import { createWhatsappReplyGenerator } from '../src/modules/whatsapp/agent-reply.ts';
import { createWhatsappCloudSender } from '../src/modules/whatsapp/cloud-api.ts';

function fixture(stage) {
  const scope = { businessAccountId: '123', phoneNumberId: '456' };
  const payload = { object: 'whatsapp_business_account', entry: [{ id: '123', changes: [{
    field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '456' },
      messages: [{ id: 'wamid.in', from: '5491112345678', type: 'text', text: { body: 'Hola' } }] },
  }] }] };
  const row = { id: 'event', ...scope, kind: 'message', externalId: 'wamid.in',
    entryIndex: 0, changeIndex: 0, itemIndex: 0, attempts: 0, leaseToken: 'synthetic',
    leaseUntil: null, replyText: null, delivery: { payload }, state: 'PENDING', nextAttemptAt: null };
  let clock = new Date('2026-12-30T00:00:00Z');
  let enabled = true, modelCalls = 0, release, signal, settled;
  const completed = new Promise(resolve => { settled = resolve; });
  const outbound = [];
  const wait = init => { signal = init.signal; return new Promise(resolve => { release = resolve; }); };
  const repository = {
    async recover() {},
    async claim(now) {
      if (!['PENDING', 'RETRY'].includes(row.state) || (row.nextAttemptAt && row.nextAttemptAt > now)) return null;
      row.state = 'PROCESSING'; row.attempts++; return structuredClone(row);
    },
    async transition(event, expected, update) {
      if (row.state !== expected || row.leaseToken !== event.leaseToken) return false;
      Object.assign(row, update); return true;
    },
  };
  const generate = createWhatsappReplyGenerator({ apiKey: 'synthetic-key', repository: {
    async getSettings() { return { enabled, model: 'gpt-4.1-mini', instructions: 'Public assistant', version: 1 }; },
    async publishedIdentity() { return null; },
    async searchPublicPosts() { return []; },
    async approvedKnowledge() { assert.fail('private access'); },
  }, async fetcher(_url, init) {
    modelCalls++; assert.equal(JSON.parse(init.body).tools, undefined);
    if (stage === 'model') await wait(init);
    return Response.json({ choices: [{ message: { content: 'Hola desde Koru' } }] });
  } });
  const sender = createWhatsappCloudSender({ accessToken: 'synthetic-token', phoneNumberId: '456', apiVersion: 'v27.0' }, async (_url, init) => {
    outbound.push(JSON.parse(init.body));
    if (stage === 'send') await wait(init);
    return !stage && outbound.length === 1 ? new Response('', { status: 429 }) : Response.json({ messages: [{ id: 'wamid.out' }] });
  });
  const drain = createWhatsappConsumer({ repository, scope, now: () => clock,
    isEnabled: async () => enabled,
    generateReply: async text => { try { return await generate(text); } finally { if (stage === 'model') settled(); } },
    send: async message => { try { return await sender(message); } finally { if (stage === 'send') settled(); } },
  });
  return { row, outbound, drain, completed, modelCalls: () => modelCalls,
    advance(ms) { clock = new Date(+clock + ms); }, disable() { enabled = false; },
    release() { release(); }, signal: () => signal };
}

test('S1/S2 actual reply and sender compose: 429 safe retry, persisted reply, disabled gate', async () => {
  const f = fixture();
  assert.equal(await f.drain(), 1);
  assert.equal(f.row.state, 'RETRY'); assert.equal(f.row.errorCode, 'SEND_RETRY_SAFE');
  assert.equal(await f.drain(), 0);
  f.advance(30_000); assert.equal(await f.drain(), 1);
  assert.equal(f.row.state, 'SENT'); assert.equal(f.row.outboundId, 'wamid.out');
  assert.equal(f.modelCalls(), 1); assert.equal(f.outbound.length, 2);
  assert.deepEqual(f.outbound[0], f.outbound[1]);
  assert.equal(f.outbound[0].context.message_id, 'wamid.in');
  Object.assign(f.row, { state: 'RETRY', nextAttemptAt: null }); f.disable();
  assert.equal(await f.drain(), 1); assert.equal(f.row.state, 'SKIPPED');
  assert.equal(f.modelCalls(), 1); assert.equal(f.outbound.length, 2);
});

for (const stage of ['model', 'send']) test(`S1/S2 actual ${stage} adapter late completion cannot resume delivery`, async () => {
  const f = fixture(stage);
  await f.drain();
  assert.equal(f.row.state, stage === 'model' ? 'RETRY' : 'UNKNOWN');
  assert.equal(f.row.errorCode, stage === 'model' ? 'REPLY_FAILED' : 'SEND_UNKNOWN');
  assert.equal(f.signal().aborted, false);
  const snapshot = JSON.stringify(f.row);
  f.release(); await f.completed;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.signal().aborted, true);
  assert.equal(JSON.stringify(f.row), snapshot);
  assert.equal(f.outbound.length, stage === 'model' ? 0 : 1);
  if (stage === 'send') { f.advance(120_000); assert.equal(await f.drain(), 0); assert.equal(f.outbound.length, 1); }
});
