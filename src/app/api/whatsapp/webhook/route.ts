import { after } from 'next/server';
import { createWhatsappWebhookHandlers } from '@/modules/whatsapp/webhook';
import { drainWhatsappInbox } from '@/modules/whatsapp/processing-server';
import { persistWhatsappInbox } from '@/modules/whatsapp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const handlers = createWhatsappWebhookHandlers(() => ({
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
  appSecret: process.env.META_APP_SECRET,
  businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
}), persistWhatsappInbox);

export function GET(request: Request) {
  return handlers.GET(request);
}

export async function POST(request: Request) {
  const response = await handlers.POST(request);
  if (response.status === 200) {
    try {
      // The signed delivery has committed. Do not keep Meta waiting on providers.
      after(async () => {
        try { await drainWhatsappInbox(); }
        catch { /* Durable events remain recoverable through the protected drain. */ }
      });
    } catch {
      // A scheduling failure must not undo acknowledgement of a committed event.
    }
  }
  return response;
}
