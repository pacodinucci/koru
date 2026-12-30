import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { InboxPayloadError, prepareWhatsappInbox } from './inbox.ts';
import type { InboxStore } from './inbox.ts';

type Configuration = { verifyToken?: string; appSecret?: string; businessAccountId?: string; phoneNumberId?: string };
const MAX_BODY_BYTES = 1024 * 1024;

function reply(text: string, status: number) {
  return new Response(text, { status, headers: {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}

function sameToken(actual: string, expected: string) {
  return timingSafeEqual(createHash('sha256').update(actual).digest(), createHash('sha256').update(expected).digest());
}

// No payloads, phone numbers, credentials or signatures are logged here.
export function createWhatsappWebhookHandlers(readConfiguration: () => Configuration, persist?: InboxStore) {
  return {
    async GET(request: Request): Promise<Response> {
      const { verifyToken } = readConfiguration();
      if (!verifyToken?.trim()) return reply('Webhook is not configured', 503);
      const parameters = new URL(request.url).searchParams;
      const keys = ['hub.mode', 'hub.verify_token', 'hub.challenge'];
      if (keys.some(key => parameters.getAll(key).length !== 1)) return reply('Forbidden', 403);
      const challenge = parameters.get('hub.challenge')!;
      if (parameters.get('hub.mode') !== 'subscribe' || !challenge || challenge.length > 1024
        || !sameToken(parameters.get('hub.verify_token')!, verifyToken)) return reply('Forbidden', 403);
      return reply(challenge, 200);
    },

    async POST(request: Request): Promise<Response> {
      const { appSecret, businessAccountId, phoneNumberId } = readConfiguration();
      if (!appSecret?.trim()) return reply('Webhook is not configured', 503);
      const signature = request.headers.get('x-hub-signature-256') ?? '';
      if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return reply('Invalid signature', 401);
      const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (contentType !== 'application/json') return reply('Unsupported media type', 415);
      const contentLength = request.headers.get('content-length');
      if (contentLength && Number(contentLength) > MAX_BODY_BYTES) return reply('Payload too large', 413);

      const reader = request.body?.getReader();
      if (!reader) return reply('Invalid payload', 400);
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_BODY_BYTES) {
            await reader.cancel();
            return reply('Payload too large', 413);
          }
          chunks.push(value);
        }
      } catch {
        return reply('Invalid payload', 400);
      } finally {
        reader.releaseLock();
      }
      const rawBody = Buffer.concat(chunks, length);
      const expected = createHmac('sha256', appSecret).update(rawBody).digest();
      if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return reply('Invalid signature', 401);

      let payload: unknown;
      try {
        payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)
          || !('object' in payload) || payload.object !== 'whatsapp_business_account'
          || !('entry' in payload) || !Array.isArray(payload.entry)) return reply('Invalid payload', 400);
      } catch {
        return reply('Invalid payload', 400);
      }

      if (!persist) return reply('Event processing is not configured', 503);
      if (!businessAccountId?.trim() || !phoneNumberId?.trim()) return reply('Webhook is not configured', 503);
      let batch;
      try {
        batch = prepareWhatsappInbox(payload, { businessAccountId, phoneNumberId });
      } catch (error) {
        if (error instanceof InboxPayloadError) return reply(error.message, error.status);
        return reply('Invalid payload', 400);
      }
      try {
        await persist(batch);
      } catch {
        // Never expose DB errors or acknowledge events that did not commit.
        return reply('Event storage unavailable', 503);
      }
      return reply('EVENT_RECEIVED', 200);
    },
  };
}
