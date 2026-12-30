import 'server-only';
import { prisma } from '@/lib/prisma';
import { createAgentRepository } from '../agent/repository';
import { createWhatsappReplyGenerator } from './agent-reply';

// Separate public-only TypeScript channel adapter, not the authenticated Python
// runtime. Read-only repository access; no fabricated actor or admin bootstrap.
export async function generateWhatsappReply(text: string): Promise<string> {
  const repository = createAgentRepository(prisma);
  return createWhatsappReplyGenerator({
    repository: {
      getSettings: () => repository.getSettings(),
      publishedIdentity: () => repository.publishedIdentity!(),
      searchPublicPosts: (query, limit) => repository.searchPublicPosts(query, limit),
    },
    apiKey: process.env.OPENAI_API_KEY,
  })(text);
}
