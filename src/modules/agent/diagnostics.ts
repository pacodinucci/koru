import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

type Stage = 'bootstrap' | 'tools' | 'authentication' | 'settings' | 'approved_knowledge' | 'published_identity' | 'tool_execution';
type Observer = { log: (line: string) => void; now: () => number };
type Context = Observer & { requestId: string };
const context = new AsyncLocalStorage<Context>();
const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function emit(ctx: Context, stage: Stage, finish: boolean, elapsed: number, outcome: 'started' | 'ok' | 'error', status: number | null = null) {
  // Build the entire allowlisted payload here; never serialize input or exceptions.
  try {
    ctx.log(JSON.stringify({ event: finish ? 'agent.span.finish' : 'agent.span.start', stage, request_id: ctx.requestId, elapsed_ms: Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(elapsed))), outcome, status }));
  } catch { /* Observability must not affect business responses. */ }
}
function clock(ctx: Context) { try { const value = ctx.now(); return Number.isFinite(value) ? value : 0; } catch { return 0; } }
export async function agentStage<T>(stage: Stage, operation: () => Promise<T>): Promise<T> {
  const ctx = context.getStore();
  if (!ctx) return operation(); // Only instrument requests entering the agent HTTP boundary.
  const start = clock(ctx); emit(ctx, stage, false, 0, 'started');
  try {
    const result = await operation(); emit(ctx, stage, true, clock(ctx) - start, 'ok'); return result;
  } catch (error) {
    emit(ctx, stage, true, clock(ctx) - start, 'error'); throw error;
  }
}
export function createAgentDiagnostics(observer: Partial<Observer> = {}) {
  const log = observer.log ?? ((line: string) => console.info(line));
  const now = observer.now ?? (() => performance.now());
  return {
    async request(request: Request | undefined, stage: 'bootstrap' | 'tools', operation: () => Promise<Response>): Promise<Response> {
      const supplied = request?.headers.get('X-Request-ID');
      const requestId = supplied && canonicalUuid.test(supplied) ? supplied : randomUUID();
      return context.run({ requestId, log, now }, async () => {
        const ctx = context.getStore()!; const start = clock(ctx);
        emit(ctx, stage, false, 0, 'started');
        try {
          const response = await operation();
          response.headers.set('X-Request-ID', requestId);
          emit(ctx, stage, true, clock(ctx) - start, response.status >= 400 ? 'error' : 'ok', response.status);
          return response;
        } catch (error) {
          emit(ctx, stage, true, clock(ctx) - start, 'error'); throw error;
        }
      });
    },
  };
}
export const agentDiagnostics = createAgentDiagnostics();
