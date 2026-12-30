import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatsappConsumer } from '../src/modules/whatsapp/consumer.ts';
import { createWhatsappConsumerRepository } from '../src/modules/whatsapp/consumer-repository.ts';
import { prepareWhatsappInbox } from '../src/modules/whatsapp/inbox.ts';

const scope = { businessAccountId: 'waba-1', phoneNumberId: 'phone-1' };
const envelope = () => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'phone-1' }, messages: [{ id: 'incoming-1', from: '5491100000000', type: 'text', text: { body: 'Hola' } }] } }] }] });
// A synchronous conditional-update fake models database CAS; no real DB or network.
function fixture(options = {}) {
  let now = new Date('2026-12-30T16:00:00Z');
  const payload = envelope();
  const batch = prepareWhatsappInbox(payload, scope);
  const rows = batch.events.map((event, i) => ({ ...event, id: `event-${i}`, state: 'PENDING', attempts: 0, leaseToken: null, leaseUntil: null, nextAttemptAt: null, replyText: null, errorCode: null, outboundId: null, createdAt: now, delivery: { payload } }));
  const matches = (row, where) => Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some(part => matches(row, part));
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('in' in value) return value.in.includes(row[key]);
      if ('lt' in value) return row[key] < value.lt;
      if ('lte' in value) return row[key] !== null && row[key] <= value.lte;
      if ('gt' in value) return row[key] !== null && row[key] > value.gt;
    }
    return row[key] === value;
  });
  const database = { whatsappInboxEvent: {
    async findMany({ where, take }) { return structuredClone(rows.filter(row => matches(row, where)).slice(0, take)); },
    async updateMany({ where, data }) {
      if (options.failState === data.state) throw new Error('synthetic private database failure');
      let count = 0;
      for (const row of rows) if (matches(row, where)) { Object.assign(row, structuredClone(data)); count++; }
      return { count };
    },
  } };
  const calls = { model: [], sends: [] };
  const repository = createWhatsappConsumerRepository(database);
  const drain = createWhatsappConsumer({ repository, scope, now: () => now,
    isEnabled: async () => options.enabledCheck ? options.enabledCheck() : options.enabled !== false,
    generateReply: async text => { calls.model.push(text); return options.model ? options.model(text) : 'Respuesta pública'; },
    send: async message => { calls.sends.push(message); assert.equal(rows[0].state, 'SENDING'); assert.equal(rows[0].replyText, 'Respuesta pública'); return options.send ? options.send(message) : { id: 'outgoing-1' }; },
  });
  return { rows, calls, drain, advance(ms) { now = new Date(+now + ms); }, payload };
}

test('concurrent drains and duplicate input consume a durable event only once', async () => {
  const f = fixture();
  const counts = await Promise.all([f.drain(), f.drain()]);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 1);
  assert.deepEqual(f.calls.model, ['Hola']);
  assert.deepEqual(f.calls.sends, [{ to: '5491100000000', text: 'Respuesta pública', replyTo: 'incoming-1' }]);
  assert.equal(f.rows[0].state, 'SENT'); assert.equal(f.rows[0].outboundId, 'outgoing-1');
  assert.equal(f.rows[0].attempts, 1); assert.equal(await f.drain(), 0);
});

test('model failures retry with backoff and stop at three attempts without sending', async () => {
  const f = fixture({ model: () => { throw new Error('private raw exception'); } });
  for (let i = 1; i <= 3; i++) {
    assert.equal(await f.drain(), 1); assert.equal(f.rows[0].attempts, i);
    assert.equal(f.rows[0].state, i === 3 ? 'FAILED' : 'RETRY');
    assert.equal(f.rows[0].errorCode, 'REPLY_FAILED');
    assert.equal(await f.drain(), 0); f.advance(120_000);
  }
  assert.equal(f.calls.model.length, 3); assert.deepEqual(f.calls.sends, []);
});

test('definitely-not-sent errors reuse persisted reply, bounded retry then success', async () => {
  let failures = 1;
  const f = fixture({ send: () => { if (failures--) throw Object.assign(new Error('private'), { code: 'RATE_LIMITED', retrySafe: true }); return { id: 'outgoing-2' }; } });
  await f.drain(); assert.equal(f.rows[0].state, 'RETRY'); assert.equal(f.rows[0].errorCode, 'SEND_RETRY_SAFE');
  assert.equal(await f.drain(), 0); f.advance(120_000); await f.drain();
  assert.equal(f.rows[0].state, 'SENT'); assert.equal(f.calls.model.length, 1); assert.equal(f.calls.sends.length, 2);
});

test('safe transport retries stop at the attempt cap and never regenerate the reply', async () => {
  const f = fixture({ send: () => { throw Object.assign(new Error('private'), { retrySafe: true }); } });
  for (let i = 0; i < 3; i++) { await f.drain(); f.advance(120_000); }
  assert.equal(f.rows[0].state, 'FAILED'); assert.equal(f.rows[0].attempts, 3);
  assert.equal(f.rows[0].errorCode, 'SEND_RETRY_SAFE'); assert.equal(await f.drain(), 0);
  assert.equal(f.calls.model.length, 1); assert.equal(f.calls.sends.length, 3);
});

test('ambiguous sends never resend, including malformed success', async () => {
  for (const send of [() => { throw new Error('network secret'); }, () => ({})]) {
    const f = fixture({ send }); await f.drain();
    assert.equal(f.rows[0].state, 'UNKNOWN'); assert.equal(f.rows[0].errorCode, 'SEND_UNKNOWN');
    f.advance(120_000); assert.equal(await f.drain(), 0); assert.equal(f.calls.sends.length, 1);
  }
});

test('stale SENDING becomes UNKNOWN, stale pre-send PROCESSING can recover', async () => {
  for (const state of ['SENDING', 'PROCESSING']) {
    const f = fixture(); Object.assign(f.rows[0], { state, attempts: 1, leaseToken: 'old', leaseUntil: new Date('2026-12-30T15:59:00Z') });
    await f.drain(); assert.equal(f.rows[0].state, state === 'SENDING' ? 'UNKNOWN' : 'SENT');
    assert.equal(f.calls.sends.length, state === 'SENDING' ? 0 : 1);
  }
  const capped = fixture(); Object.assign(capped.rows[0], { state: 'PROCESSING', attempts: 3, leaseToken: 'old', leaseUntil: new Date(0) });
  await capped.drain(); assert.equal(capped.rows[0].state, 'FAILED'); assert.deepEqual(capped.calls.sends, []);
});

test('disabled or unavailable public agent skips with a bounded code', async () => {
  const f = fixture({ model: () => { throw Object.assign(new Error('private'), { code: 'AGENT_DISABLED' }); } });
  await f.drain(); assert.equal(f.rows[0].state, 'SKIPPED'); assert.equal(f.rows[0].errorCode, 'AGENT_UNAVAILABLE');
  assert.deepEqual(f.calls.sends, []);
});

test('disabled agent never generates or sends, including retries with a persisted reply', async () => {
  for (const replyText of [null, 'Respuesta pública']) {
    const f = fixture({ enabled: false }); f.rows[0].replyText = replyText;
    await f.drain(); assert.equal(f.rows[0].state, 'SKIPPED'); assert.equal(f.rows[0].errorCode, 'AGENT_UNAVAILABLE');
    assert.deepEqual(f.calls, { model: [], sends: [] });
  }
});

test('unavailable enablement check fails closed without exposing its exception', async () => {
  const f = fixture({ enabledCheck: () => { throw new Error('private settings failure'); } });
  await f.drain(); assert.equal(f.rows[0].state, 'RETRY'); assert.equal(f.rows[0].errorCode, 'AGENT_CHECK_FAILED');
  assert.deepEqual(f.calls, { model: [], sends: [] });
});

test('unsupported/status events, wrong scope and invalid locators/text never call external dependencies', async () => {
  const variants = [
    f => { f.rows[0].kind = 'status'; }, f => { f.rows[0].kind = 'other'; },
    f => { f.rows[0].businessAccountId = 'other'; }, f => { f.rows[0].phoneNumberId = 'other'; }, f => { f.payload.entry[0].id = 'other'; },
    f => { f.payload.entry[0].changes[0].value.metadata.phone_number_id = 'other'; },
    f => { f.rows[0].itemIndex = -1; }, f => { f.rows[0].externalId = 'wrong'; },
    ...[{ type: 'image' }, { from: 'bad' }, { from: '1'.repeat(16) }, { text: { body: '' } }, { text: { body: '   ' } }, { text: { body: 'x'.repeat(4097) } }].map(patch => f => Object.assign(f.payload.entry[0].changes[0].value.messages[0], patch)),
  ];
  for (const change of variants) {
    const f = fixture(); change(f); await f.drain();
    assert.equal(f.rows[0].state, 'SKIPPED'); assert.deepEqual(f.calls, { model: [], sends: [] });
    assert.equal(await f.drain(), 0);
  }
});

test('bounded batch leaves remaining events pending', async () => {
  const f = fixture();
  for (let i = 1; i < 5; i++) f.rows.push({ ...structuredClone(f.rows[0]), id: `event-${i}` });
  assert.equal(await f.drain(), 2); assert.equal(f.rows.filter(row => row.state === 'PENDING').length, 3);
});

test('expired owner cannot send after a concurrent recovery wins its lease', async () => {
  let release;
  let entered;
  let generations = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const f = fixture({ model: () => {
    if (generations++) return 'Respuesta pública';
    entered(); return new Promise(resolve => { release = resolve; });
  } });
  const pending = f.drain(); await started;
  f.advance(120_000); await f.drain();
  release('Respuesta pública'); await pending;
  assert.equal(f.calls.sends.length, 1); assert.equal(f.rows[0].state, 'SENT'); assert.equal(f.rows[0].attempts, 2);
});

test('database failure before transport never sends; failure after success never enables automatic resend', async () => {
  for (const failState of ['SENDING', 'SENT']) {
    const options = { failState };
    const f = fixture(options);
    await assert.rejects(f.drain(), /synthetic private database failure/);
    assert.equal(f.calls.sends.length, failState === 'SENDING' ? 0 : 1);
    assert.equal(f.rows[0].state, failState === 'SENDING' ? 'PROCESSING' : 'SENDING');
    if (failState === 'SENT') {
      f.advance(120_000); await f.drain(); assert.equal(f.rows[0].state, 'UNKNOWN'); assert.equal(f.calls.sends.length, 1);
    }
  }
});

test('timeouts fence late model results and preserve late transport results as UNKNOWN', async () => {
  for (const stage of ['model', 'send']) {
    let release;
    const f = fixture({ [stage]: () => new Promise(resolve => { release = resolve; }) });
    await f.drain();
    assert.equal(f.rows[0].state, stage === 'model' ? 'RETRY' : 'UNKNOWN');
    assert.equal(f.rows[0].errorCode, stage === 'model' ? 'REPLY_FAILED' : 'SEND_UNKNOWN');
    release(stage === 'model' ? 'Respuesta pública' : { id: 'late-id' });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(f.calls.sends.length, stage === 'model' ? 0 : 1);
    assert.equal(f.rows[0].state, stage === 'model' ? 'RETRY' : 'UNKNOWN');
  }
});
