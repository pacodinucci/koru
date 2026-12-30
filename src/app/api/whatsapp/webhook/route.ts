import { createWhatsappWebhookHandlers } from '@/modules/whatsapp/webhook';
import { persistWhatsappInbox } from '@/modules/whatsapp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createWhatsappWebhookHandlers(() => ({
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
  appSecret: process.env.META_APP_SECRET,
  businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
}), persistWhatsappInbox);

export function GET(request: Request) {
  return handlers.GET(request);
}

export function POST(request: Request) {
  return handlers.POST(request);
}
