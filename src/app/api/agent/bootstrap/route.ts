import { createAgentHandlers } from '@/modules/agent/core';
import { agentService } from '@/modules/agent/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const handlers = createAgentHandlers(agentService);

export function GET(request: Request) {
  return handlers.GET(request);
}
