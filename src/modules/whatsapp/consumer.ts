export type ClaimedEvent = {
  id: string; businessAccountId: string; phoneNumberId: string; kind: string; externalId: string | null;
  entryIndex: number; changeIndex: number; itemIndex: number | null;
  attempts: number; leaseToken: string | null; leaseUntil: Date | null; replyText: string | null;
  delivery: { payload: unknown };
};
export type ProcessingUpdate = {
  state: string; errorCode?: string | null; replyText?: string; outboundId?: string;
  nextAttemptAt?: Date | null;
};
export type ConsumerRepository = {
  recover(now: Date): Promise<void>;
  claim(now: Date): Promise<ClaimedEvent | null>;
  transition(event: ClaimedEvent, expectedState: 'PROCESSING' | 'SENDING', update: ProcessingUpdate, now: Date): Promise<boolean>;
};
type Scope = { businessAccountId: string; phoneNumberId: string };
type Dependencies = {
  repository: ConsumerRepository; scope: Scope; now?: () => Date;
  isEnabled(): Promise<boolean>;
  generateReply(text: string): Promise<string>;
  send(message: { to: string; text: string; replyTo?: string }): Promise<{ id: string }>;
};
const BATCH_LIMIT = 2;
const BUDGET_MS = 22_000;
const CALL_TIMEOUT_MS = 5_000;
const ENABLED_TIMEOUT_MS = 1_000;
const MAX_ATTEMPTS = 3;
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function item(value: unknown, index: number | null): unknown {
  return Array.isArray(value) && index !== null && Number.isInteger(index) && index >= 0 ? value[index] : undefined;
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 4096;
}
function incoming(event: ClaimedEvent, scope: Scope) {
  if (!scope.businessAccountId || !scope.phoneNumberId || event.businessAccountId !== scope.businessAccountId || event.phoneNumberId !== scope.phoneNumberId) return null;
  const payload = object(event.delivery.payload);
  const entry = object(item(payload.entry, event.entryIndex));
  const change = object(item(entry.changes, event.changeIndex));
  const value = object(change.value);
  const message = object(item(value.messages, event.itemIndex));
  if (payload.object !== 'whatsapp_business_account' || entry.id !== scope.businessAccountId ||
      object(value.metadata).phone_number_id !== scope.phoneNumberId || change.field !== 'messages' ||
      value.messaging_product !== 'whatsapp' || event.kind !== 'message' || message.type !== 'text' ||
      typeof event.externalId !== 'string' || !event.externalId.trim() || event.externalId.length > 256 || message.id !== event.externalId ||
      typeof message.from !== 'string' || !/^[1-9][0-9]{6,14}$/.test(message.from) || !text(object(message.text).body)) return null;
  return { to: message.from, body: object(message.text).body as string, replyTo: event.externalId };
}
async function bounded<T>(work: () => Promise<T>, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A timed-out send is ambiguous. Its eventual result cannot start another send
    // or mutate durable state. No transaction is held during either network call.
    return await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('CALL_TIMEOUT')), timeoutMs);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

export function createWhatsappConsumer({ repository, scope, isEnabled, generateReply, send, now = () => new Date() }: Dependencies) {
  return async function drain(): Promise<number> {
    const started = Date.now();
    await repository.recover(now());
    let processed = 0;
    for (let i = 0; i < BATCH_LIMIT && Date.now() - started < BUDGET_MS - 2 * CALL_TIMEOUT_MS - ENABLED_TIMEOUT_MS; i++) {
      const event = await repository.claim(now());
      if (!event) break;
      processed++;
      const update = (expected: 'PROCESSING' | 'SENDING', data: ProcessingUpdate) => repository.transition(event, expected, data, now());
      const retry = (expected: 'PROCESSING' | 'SENDING', errorCode: string) => update(expected, {
        state: event.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'RETRY', errorCode,
        nextAttemptAt: new Date(now().getTime() + 30_000 * 2 ** (event.attempts - 1)),
      });
      const message = incoming(event, scope);
      if (!message) { await update('PROCESSING', { state: 'SKIPPED', errorCode: 'UNSUPPORTED_OR_SCOPE' }); continue; }
      // Check even when reusing a persisted reply: disabling the agent must not
      // leave retrying messages able to bypass the current enablement gate.
      let enabled;
      try { enabled = await bounded(isEnabled, ENABLED_TIMEOUT_MS); }
      catch { await retry('PROCESSING', 'AGENT_CHECK_FAILED'); continue; }
      if (!enabled) { await update('PROCESSING', { state: 'SKIPPED', errorCode: 'AGENT_UNAVAILABLE' }); continue; }
      let reply = event.replyText;
      if (!reply) {
        try {
          reply = await bounded(() => generateReply(message.body));
          if (!text(reply)) throw new Error('INVALID_REPLY');
        } catch (error) {
          // Never persist exception messages, provider payloads, phone numbers or text.
          if (['AGENT_DISABLED', 'AGENT_NOT_CONFIGURED', 'IDENTITY_NOT_PUBLISHED'].includes(String(object(error).code))) {
            await update('PROCESSING', { state: 'SKIPPED', errorCode: 'AGENT_UNAVAILABLE' });
          } else await retry('PROCESSING', 'REPLY_FAILED');
          continue;
        }
      }
      if (!text(reply)) { await update('PROCESSING', { state: 'FAILED', errorCode: 'INVALID_REPLY' }); continue; }
      const replyText = reply;
      // Reply and attempt are durable before transport. A lease-token fence prevents
      // a recovered/expired owner from sending. A crash after this write is UNKNOWN.
      if (!await update('PROCESSING', { state: 'SENDING', replyText, errorCode: null })) continue;
      let sent;
      try {
        sent = await bounded(() => send({ to: message.to, text: replyText, replyTo: message.replyTo }));
      } catch (error) {
        if (object(error).retrySafe === true) await retry('SENDING', 'SEND_RETRY_SAFE');
        else await update('SENDING', { state: 'UNKNOWN', errorCode: 'SEND_UNKNOWN' });
        continue;
      }
      if (typeof sent?.id !== 'string' || !sent.id.trim() || sent.id.length > 256) {
        await update('SENDING', { state: 'UNKNOWN', errorCode: 'SEND_UNKNOWN' });
        continue;
      }
      // A failed database acknowledgement leaves SENDING, never a send retry.
      await update('SENDING', { state: 'SENT', outboundId: sent.id, errorCode: null });
    }
    return processed;
  };
}
