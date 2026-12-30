import { createHash, timingSafeEqual } from 'node:crypto';
import { createWhatsappConsumer } from './consumer.ts';
import { createWhatsappConsumerRepository } from './consumer-repository.ts';

function response(status: number, body: string) {
  return new Response(body, { status, headers: {
    'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  } });
}
export function createWhatsappProcessHandler(secret: () => string | undefined, drain: () => Promise<number>) {
  return async function POST(request: Request) {
    const expected = secret();
    if (!expected || !expected.trim() || expected.length > 1024) return response(503, 'Processing is not configured');
    const authorization = request.headers.get('authorization') ?? '';
    if (authorization.length > 1100) return response(401, 'Unauthorized');
    const digest = (value: string) => createHash('sha256').update(value).digest();
    if (!timingSafeEqual(digest(authorization), digest(`Bearer ${expected}`))) return response(401, 'Unauthorized');
    try { return response(200, `Processed: ${await drain()}`); }
    catch { return response(503, 'Processing unavailable'); }
  };
}

export async function drainWhatsappInbox(): Promise<number> {
  const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';
  if (!businessAccountId?.trim() || !phoneNumberId?.trim() || !accessToken?.trim()) throw new Error('PROCESSING_NOT_CONFIGURED');
  // Initialization only happens behind auth, never on rejected requests. Credentials
  // and transport are kept server-side; replies have no user/family tool context.
  const [{ prisma }, { generateWhatsappReply }, { createWhatsappCloudSender }] = await Promise.all([
    import('@/lib/prisma'), import('./reply-server.ts'), import('./cloud-api.ts'),
  ]);
  return createWhatsappConsumer({
    repository: createWhatsappConsumerRepository(prisma), scope: { businessAccountId, phoneNumberId },
    isEnabled: async () => (await prisma.agentSettings.findUnique({ where: { id: 'default' }, select: { enabled: true } }))?.enabled === true,
    generateReply: generateWhatsappReply, send: createWhatsappCloudSender({ accessToken, phoneNumberId, apiVersion }),
  })();
}
