import { randomUUID } from 'node:crypto';
import type { ClaimedEvent, ConsumerRepository, ProcessingUpdate } from './consumer.ts';

type StoredEvent = Omit<ClaimedEvent, 'delivery'> & {
  state: string; nextAttemptAt: Date | null; createdAt: Date;
  delivery?: ClaimedEvent['delivery'];
};
type EventFilter = {
  id?: string; state?: string | { in: string[] }; attempts?: number | { lt: number };
  leaseToken?: string | null; leaseUntil?: { lte?: Date; gt?: Date };
  nextAttemptAt?: null | { lte: Date }; OR?: EventFilter[];
};
type EventDatabase = { whatsappInboxEvent: {
  findMany(input: { where: EventFilter; take: number; orderBy: ({ createdAt: 'asc' } | { id: 'asc' })[]; include?: { delivery: true } }): Promise<StoredEvent[]>;
  updateMany(input: { where: EventFilter; data: ProcessingUpdate & { attempts?: number; leaseToken?: string | null; leaseUntil?: Date | null } }): Promise<{ count: number }>;
} };
export const MAX_ATTEMPTS = 3;
const LEASE_MS = 60_000;
const SCAN_LIMIT = 10;

export function createWhatsappConsumerRepository(database: EventDatabase): ConsumerRepository {
  const events = database.whatsappInboxEvent;
  return {
    async recover(now) {
      // Bounded cleanup. A stale SENDING may have reached Meta: never retry it.
      const stale = await events.findMany({
        where: { state: { in: ['PROCESSING', 'SENDING'] }, leaseUntil: { lte: now } },
        take: SCAN_LIMIT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      for (const event of stale) {
        const ambiguous = event.state === 'SENDING';
        await events.updateMany({
          where: { id: event.id, state: event.state, leaseToken: event.leaseToken, leaseUntil: { lte: now } },
          data: { state: ambiguous ? 'UNKNOWN' : event.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'RETRY',
            errorCode: ambiguous ? 'STALE_SENDING' : 'STALE_PROCESSING', nextAttemptAt: now,
            leaseToken: null, leaseUntil: null },
        });
      }
    },
    async claim(now) {
      const candidates = await events.findMany({
        where: { state: { in: ['PENDING', 'RETRY'] }, attempts: { lt: MAX_ATTEMPTS },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        take: SCAN_LIMIT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { delivery: true },
      });
      for (const event of candidates) {
        // The immutable delivery is required for locator validation. A missing
        // relation is a repository invariant failure, never permission to reply.
        if (!event.delivery) throw new Error('INBOX_DELIVERY_MISSING');
        const leaseToken = randomUUID();
        const leaseUntil = new Date(now.getTime() + LEASE_MS);
        // The conditional write, not this SELECT, arbitrates concurrent drains.
        const result = await events.updateMany({
          where: { id: event.id, state: event.state, attempts: event.attempts, leaseToken: event.leaseToken,
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
          data: { state: 'PROCESSING', attempts: event.attempts + 1, leaseToken, leaseUntil, nextAttemptAt: null, errorCode: null },
        });
        if (result.count === 1) return { ...event, delivery: event.delivery, attempts: event.attempts + 1, leaseToken, leaseUntil };
      }
      return null;
    },
    async transition(event, expectedState, update, now) {
      const result = await events.updateMany({
        where: { id: event.id, state: expectedState, leaseToken: event.leaseToken, leaseUntil: { gt: now } },
        data: update,
      });
      return result.count === 1;
    },
  };
}
