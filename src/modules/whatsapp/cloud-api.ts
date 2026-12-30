export class WhatsappSendError extends Error {
  readonly code: string;
  readonly retrySafe: boolean;
  constructor(code: string, retrySafe: boolean) {
    super(`WhatsApp send failed (${code})`);
    this.name = 'WhatsappSendError';
    this.code = code;
    this.retrySafe = retrySafe;
  }
}

// Shared bounded HTTP primitive for the two restricted channel providers. The
// deadline covers headers AND streamed body; no provider error body is retained.
export async function boundedProviderRequest(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  checkStatus: (status: number) => void,
): Promise<unknown> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('Provider deadline exceeded')); }, 15000);
  });
  const request = async () => {
    const response = await fetcher(url, { ...init, signal: controller.signal, redirect: 'error' });
    try { checkStatus(response.status); } catch (error) {
      void response.body?.cancel().catch(() => {});
      throw error;
    }
    if (!response.body) throw new Error('Missing provider body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 65536) throw new Error('Provider body too large');
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };
  try { return await Promise.race([request(), deadline]); }
  finally { if (timer) clearTimeout(timer); controller.abort(); }
}

export function createWhatsappCloudSender(
  config: { accessToken: string; phoneNumberId: string; apiVersion: string },
  fetcher: typeof fetch = fetch,
): (message: { to: string; text: string; replyTo?: string }) => Promise<{ id: string }> {
  if (!config || typeof config.accessToken !== 'string' || !config.accessToken.trim() || config.accessToken.length > 8192 || /\s/.test(config.accessToken)
    || typeof config.phoneNumberId !== 'string' || !/^\d{1,32}$/.test(config.phoneNumberId)
    || typeof config.apiVersion !== 'string' || !/^v[1-9]\d{0,2}\.0$/.test(config.apiVersion)) {
    throw new WhatsappSendError('invalid_config', true);
  }
  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
  const token = config.accessToken;
  return async message => {
    if (!message || typeof message.to !== 'string' || !/^[1-9]\d{6,14}$/.test(message.to)
      || typeof message.text !== 'string' || !message.text.trim() || message.text.length > 4096
      || (message.replyTo !== undefined && (typeof message.replyTo !== 'string' || !/^[A-Za-z0-9._=+/-]{1,512}$/.test(message.replyTo)))) {
      throw new WhatsappSendError('invalid_message', true);
    }
    try {
      const result = await boundedProviderRequest(url, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: message.to, type: 'text', text: { body: message.text, preview_url: false }, ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}) }),
      }, fetcher, status => {
        if (status !== 200) {
          // Only explicit client rejection statuses establish non-acceptance.
          const rejected = [400, 401, 403, 404, 405, 413, 422, 429].includes(status);
          throw new WhatsappSendError(rejected ? 'rejected' : 'uncertain_status', rejected);
        }
      });
      const data = result as { messages?: { id?: unknown }[] } | null;
      const id = data?.messages?.[0]?.id;
      if (!Array.isArray(data?.messages) || data.messages.length !== 1 || typeof id !== 'string' || !/^[A-Za-z0-9._=+/-]{1,512}$/.test(id)) throw new WhatsappSendError('uncertain_response', false);
      return { id };
    } catch (error) {
      if (error instanceof WhatsappSendError) throw error;
      // A failed connection/read/parse may follow acceptance: never auto retry.
      throw new WhatsappSendError('uncertain_delivery', false);
    }
  };
}
