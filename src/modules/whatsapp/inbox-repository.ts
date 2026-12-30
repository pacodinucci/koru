import type { InboxBatch, InboxStore } from './inbox.ts';

type InboxTransaction = {
  whatsappWebhookDelivery: { createMany(input: { data: InboxBatch['delivery'][]; skipDuplicates: true }): Promise<unknown> };
  whatsappInboxEvent: { createMany(input: { data: InboxBatch['events']; skipDuplicates: true }): Promise<unknown> };
};
type InboxDatabase = { $transaction<T>(work: (transaction: InboxTransaction) => Promise<T>): Promise<T> };

export function createWhatsappInboxStore(database: InboxDatabase): InboxStore {
  return async (batch) => {
    // Both inserts commit together. Database unique constraints, not a prior
    // SELECT or process-local cache, arbitrate retries and concurrent deliveries.
    await database.$transaction(async (transaction) => {
      await transaction.whatsappWebhookDelivery.createMany({ data: [batch.delivery], skipDuplicates: true });
      if (batch.events.length) {
        await transaction.whatsappInboxEvent.createMany({ data: batch.events, skipDuplicates: true });
      }
    });
  };
}
