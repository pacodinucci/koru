import { createHash } from 'node:crypto';

export type InboxJson = null | boolean | number | string | InboxJson[] | { [key: string]: InboxJson };
export type InboxEvent = {
  eventKey: string;
  deliveryId: string;
  businessAccountId: string;
  phoneNumberId: string;
  kind: 'message' | 'status' | 'other';
  externalId: string | null;
  entryIndex: number;
  changeIndex: number;
  itemIndex: number | null;
};
export type InboxBatch = { delivery: { id: string; payload: { [key: string]: InboxJson } }; events: InboxEvent[] };
export type InboxScope = { businessAccountId: string; phoneNumberId: string };
export type InboxStore = (batch: InboxBatch) => Promise<void>;
export class InboxPayloadError extends Error {
  readonly status: 400 | 403;
  constructor(status: 400 | 403, message: string) {
    super(message);
    this.status = status;
  }
}

function invalid(): never { throw new InboxPayloadError(400, 'Invalid payload'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) invalid();
  return value;
}
function hash(value: string) { return createHash('sha256').update(value).digest('hex'); }

// Stable serialization is bounded before any persistence or event expansion.
function canonical(value: unknown): string {
  let nodes = 0;
  function encode(item: unknown, depth: number): string {
    if (++nodes > 20_000 || depth > 32) invalid();
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return JSON.stringify(item);
    if (typeof item === 'number' && Number.isFinite(item)) return JSON.stringify(item);
    if (Array.isArray(item)) return '[' + item.map(child => encode(child, depth + 1)).join(',') + ']';
    const object = record(item);
    return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + encode(object[key], depth + 1)).join(',') + '}';
  }
  return encode(value, 0);
}

export function prepareWhatsappInbox(payload: unknown, scope: InboxScope): InboxBatch {
  const root = record(payload);
  if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry) || root.entry.length > 100) invalid();
  const serialized = canonical(payload);
  const deliveryId = hash(serialized);
  const events: InboxEvent[] = [];
  let changesSeen = 0;
  for (const [entryIndex, rawEntry] of root.entry.entries()) {
    const entry = record(rawEntry);
    const businessAccountId = identifier(entry.id);
    if (businessAccountId !== scope.businessAccountId) throw new InboxPayloadError(403, 'Account not allowed');
    if (!Array.isArray(entry.changes)) invalid();
    for (const [changeIndex, rawChange] of entry.changes.entries()) {
      if (++changesSeen > 100) invalid();
      const change = record(rawChange);
      const field = identifier(change.field);
      const value = record(change.value);
      const phoneNumberId = identifier(record(value.metadata).phone_number_id);
      if (phoneNumberId !== scope.phoneNumberId) throw new InboxPayloadError(403, 'Account not allowed');
      if (field !== 'messages' || value.messaging_product !== 'whatsapp') invalid();
      let count = 0;
      for (const [collection, kind] of [['messages', 'message'], ['statuses', 'status']] as const) {
        if (value[collection] === undefined) continue;
        const items = value[collection];
        if (!Array.isArray(items) || items.length > 100) invalid();
        for (const [itemIndex, rawItem] of items.entries()) {
          const item = record(rawItem);
          const externalId = identifier(item.id);
          const identity = [businessAccountId, phoneNumberId, kind, externalId];
          if (kind === 'status') identity.push(identifier(item.status), identifier(item.timestamp));
          events.push({
            eventKey: hash(JSON.stringify(identity)), deliveryId, businessAccountId, phoneNumberId,
            kind, externalId, entryIndex, changeIndex, itemIndex,
          });
          if (events.length > 100) invalid();
          count++;
        }
      }
      if (!count) {
        events.push({ eventKey: hash(JSON.stringify([businessAccountId, phoneNumberId, 'other', canonical(change)])),
          deliveryId, businessAccountId, phoneNumberId, kind: 'other', externalId: null,
          entryIndex, changeIndex, itemIndex: null });
        if (events.length > 100) invalid();
      }
    }
  }
  // Retain one envelope, not one copy per message. Locators refer to its arrays.
  return { delivery: { id: deliveryId, payload: JSON.parse(serialized) as { [key: string]: InboxJson } }, events };
}
