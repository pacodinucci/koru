import { createWhatsappProcessHandler, drainWhatsappInbox } from '@/modules/whatsapp/processing-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// POST only: no accidental browser/scheduler GET can initiate outbound messages.
export const POST = createWhatsappProcessHandler(() => process.env.CRON_SECRET, drainWhatsappInbox);
