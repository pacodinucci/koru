import { createAgentHandlers } from '@/modules/agent/core';
import { agentService } from '@/modules/agent/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const GET = createAgentHandlers(agentService).GET;
