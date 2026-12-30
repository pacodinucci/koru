import type { InboxBatch } from './inbox.ts';
import { createWhatsappInboxStore } from './inbox-repository.ts';

export async function persistWhatsappInbox(batch: InboxBatch): Promise<void> {
  // Verification GET and rejected POSTs never initialize the database client.
  const { prisma } = await import('@/lib/prisma');
  await createWhatsappInboxStore(prisma)(batch);
}
