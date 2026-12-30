import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createWhatsappWebhookHandlers } from '../src/modules/whatsapp/webhook.ts';
import { createWhatsappInboxStore } from '../src/modules/whatsapp/inbox-repository.ts';

const configuration = { verifyToken: 'synthetic-verify', appSecret: 'synthetic-secret', businessAccountId: 'waba-1', phoneNumberId: 'phone-1' };
const message = (id) => ({ id, from: '5491100000000', timestamp: '1798640000', type: 'text', text: { body: 'Hola' } });
const status = (state, timestamp = '1798640000') => ({ id: 'outbound-1', status: state, timestamp, recipient_id: '5491100000000' });
const payload = (messages = [message('message-1')], statuses = undefined) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'phone-1' }, ...(messages === undefined ? {} : { messages }), ...(statuses === undefined ? {} : { statuses }) } }] }] });
function request(value, signed = true) {
  const body = JSON.stringify(value);
  const signature = createHmac('sha256', configuration.appSecret).update(body).digest('hex');
  return new Request('https://example.test/api/whatsapp/webhook', { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + (signed ? signature : '0'.repeat(64)) } });
}
async function responseIs(response, status, body) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), body);
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

// Transactional fake exercises the public HTTP boundary and adapter contract.
// It is not proof of real PostgreSQL rollback or concurrent unique constraints.
function database() {
  let committed = { deliveries: [], events: [] };
  let fail = false;
  let tail = Promise.resolve();
  let transactions = 0;
  return {
    snapshot() { return structuredClone(committed); },
    failNextWrite() { fail = true; },
    countTransactions() { return transactions; },
    async $transaction(work) {
      const pending = tail.then(async () => {
        transactions++;
        const next = structuredClone(committed);
        const insert = (target, unique) => async ({ data, skipDuplicates }) => {
          assert.equal(skipDuplicates, true);
          for (const row of data) if (!target.some(old => old[unique] === row[unique])) target.push(structuredClone(row));
        };
        await work({
          whatsappWebhookDelivery: { createMany: insert(next.deliveries, 'id') },
          whatsappInboxEvent: { createMany: async (input) => {
            if (fail) { fail = false; throw new Error('synthetic secret database error'); }
            await insert(next.events, 'eventKey')(input);
          } },
        });
        committed = next;
      });
      tail = pending.catch(() => {});
      return pending;
    },
  };
}
function fixture() {
  const db = database();
  return { db, handlers: createWhatsappWebhookHandlers(() => configuration, createWhatsappInboxStore(db)) };
}

test('acknowledgement waits for durable commit and keeps original batch plus event locators', async () => {
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  let batch;
  const handlers = createWhatsappWebhookHandlers(() => configuration, async input => {
    batch = input; started(); await new Promise(resolve => { release = resolve; });
  });
  let complete = false;
  const original = payload([message('message-1'), message('message-2')]);
  const pending = handlers.POST(request(original)).then(response => { complete = true; return response; });
  await waiting;
  assert.equal(complete, false);
  release();
  await responseIs(await pending, 200, 'EVENT_RECEIVED');
  assert.deepEqual(batch.delivery.payload, original);
  assert.equal(batch.events.length, 2);
  for (const [index, event] of batch.events.entries()) {
    assert.equal(event.deliveryId, batch.delivery.id);
    assert.equal(event.itemIndex, index);
    assert.equal(event.kind, 'message');
    assert.equal(event.externalId, 'message-' + (index + 1));
  }
});

test('same messages in retries, reordered envelopes and concurrent deliveries create one event each', async () => {
  const { db, handlers } = fixture();
  const first = payload([message('message-1'), message('message-2')]);
  const reordered = payload([message('message-2'), message('message-1')]);
  const responses = await Promise.all([first, first, reordered].map(value => handlers.POST(request(value))));
  for (const response of responses) await responseIs(response, 200, 'EVENT_RECEIVED');
  const saved = db.snapshot();
  assert.equal(saved.events.length, 2);
  assert.equal(saved.deliveries.length, 2);
  assert.deepEqual(saved.events.map(event => event.externalId).sort(), ['message-1', 'message-2']);
  assert.equal(db.countTransactions(), 3);
});

test('different status transitions survive deduplication and media stays metadata only', async () => {
  const { db, handlers } = fixture();
  const input = payload([{ ...message('media-1'), type: 'image', text: undefined, image: { id: 'media-id', mime_type: 'image/png', sha256: 'synthetic-hash' } }], [status('sent'), status('delivered'), status('read')]);
  await responseIs(await handlers.POST(request(input)), 200, 'EVENT_RECEIVED');
  await responseIs(await handlers.POST(request(input)), 200, 'EVENT_RECEIVED');
  assert.equal(db.snapshot().events.length, 4);
  assert.deepEqual(db.snapshot().events.map(event => event.kind), ['message', 'status', 'status', 'status']);
  assert.equal(db.snapshot().deliveries[0].payload.entry[0].changes[0].value.messages[0].image.id, 'media-id');
});

test('database failure rolls back the whole delivery, returns sanitized 503 and permits retry', async () => {
  const { db, handlers } = fixture();
  db.failNextWrite();
  await responseIs(await handlers.POST(request(payload())), 503, 'Event storage unavailable');
  assert.deepEqual(db.snapshot(), { deliveries: [], events: [] });
  await responseIs(await handlers.POST(request(payload())), 200, 'EVENT_RECEIVED');
  assert.equal(db.snapshot().deliveries.length, 1);
  assert.equal(db.snapshot().events.length, 1);
});

test('bad signatures and invalid mixed batches leave data and transaction counters unchanged', async () => {
  const { db, handlers } = fixture();
  await responseIs(await handlers.POST(request(payload(), false)), 401, 'Invalid signature');
  const invalid = payload([message('valid'), { type: 'text' }]);
  await responseIs(await handlers.POST(request(invalid)), 400, 'Invalid payload');
  const tooMany = payload(Array.from({ length: 101 }, (_, index) => message('message-' + index)));
  await responseIs(await handlers.POST(request(tooMany)), 400, 'Invalid payload');
  assert.deepEqual(db.snapshot(), { deliveries: [], events: [] });
  assert.equal(db.countTransactions(), 0);
});

test('only configured account and phone are accepted and missing scope fails closed', async () => {
  const { db, handlers } = fixture();
  for (const change of ['account', 'phone']) {
    const foreign = payload();
    if (change === 'account') foreign.entry[0].id = 'foreign-waba';
    else foreign.entry[0].changes[0].value.metadata.phone_number_id = 'foreign-phone';
    await responseIs(await handlers.POST(request(foreign)), 403, 'Account not allowed');
  }
  const unconfigured = createWhatsappWebhookHandlers(() => ({ appSecret: configuration.appSecret }), createWhatsappInboxStore(db));
  await responseIs(await unconfigured.POST(request(payload())), 503, 'Webhook is not configured');
  assert.deepEqual(db.snapshot(), { deliveries: [], events: [] });
  assert.equal(db.countTransactions(), 0);
});

test('unknown message variants and other changes retain a durable event without business processing', async () => {
  const { db, handlers } = fixture();
  const input = payload([{ ...message('future-1'), type: 'future_message' }]);
  input.entry[0].changes[0].value.messages = undefined;
  input.entry[0].changes[0].value.errors = [{ code: 131000 }];
  await responseIs(await handlers.POST(request(input)), 200, 'EVENT_RECEIVED');
  assert.equal(db.snapshot().events.length, 1);
  assert.equal(db.snapshot().events[0].kind, 'other');
  assert.equal(db.snapshot().events[0].itemIndex, null);
});
