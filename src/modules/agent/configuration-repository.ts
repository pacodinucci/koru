import type { PrismaClient, Prisma } from '@prisma/client';
import { AgentError } from './core.ts';
import { emptyConfiguration } from './configuration.ts';
import type { Configuration, ConfigurationRepository, Publication, IdentityFields } from './configuration.ts';
type Sql = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
type StateRow = { generation: number; draftVersion: number; draft: IdentityFields | null; draftAuthorId: string | null; draftAuthorName: string | null; draftSavedAt: Date | null; currentPublicationId: string | null };
type PublicationRow = Omit<Publication, 'createdAt'> & { createdAt: Date };
async function read(db: Sql): Promise<Configuration> {
  const rows = await db.$queryRaw<StateRow[]>`SELECT * FROM "AgentIdentityState" WHERE id = 'default'`;
  if (!rows[0]) return emptyConfiguration();
  const history = await db.$queryRaw<PublicationRow[]>`SELECT * FROM "AgentIdentityPublication" ORDER BY revision ASC`;
  return { ...rows[0], draftSavedAt: rows[0].draftSavedAt?.toISOString() ?? null, history: history.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })) };
}
export function createConfigurationRepository(db: PrismaClient): ConfigurationRepository {
  return {
    // A single snapshot keeps draft, current pointer and history coherent.
    read: () => db.$transaction(tx => read(tx), { isolationLevel: 'RepeatableRead' }),
    async change(expected, mutate) {
      try {
        return await db.$transaction(async tx => {
          // Transaction-scoped advisory lock serializes even the absent singleton's first write.
          // READ COMMITTED obtains a new snapshot after a waiting lock is granted.
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(17130000, 1)`;
          const old = await read(tx);
          if (old.generation !== expected) throw new AgentError(409, 'Conflicto de versión');
          const next = mutate(structuredClone(old));
          if (old.generation === 0) await tx.$executeRaw`INSERT INTO "AgentIdentityState" (id) VALUES ('default')`;
          const changed = await tx.$executeRaw`UPDATE "AgentIdentityState" SET generation = ${next.generation}, "draftVersion" = ${next.draftVersion}, draft = ${JSON.stringify(next.draft)}::jsonb, "draftAuthorId" = ${next.draftAuthorId}, "draftAuthorName" = ${next.draftAuthorName}, "draftSavedAt" = ${next.draftSavedAt ? new Date(next.draftSavedAt) : null} WHERE id = 'default' AND generation = ${expected}`;
          if (changed !== 1) throw new AgentError(409, 'Conflicto de versión');
          for (const p of next.history.slice(old.history.length)) {
            await tx.$executeRaw`INSERT INTO "AgentIdentityPublication" (id, revision, fields, "authorId", "authorName", "createdAt") VALUES (${p.id}, ${p.revision}, ${JSON.stringify(p.fields)}::jsonb, ${p.authorId}, ${p.authorName}, ${new Date(p.createdAt)})`;
          }
          await tx.$executeRaw`UPDATE "AgentIdentityState" SET "currentPublicationId" = ${next.currentPublicationId} WHERE id = 'default'`;
          return next;
        }, { isolationLevel: 'ReadCommitted' });
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && ['P2002', 'P2034'].includes(String(error.code))) throw new AgentError(409, 'Conflicto de versión');
        throw error;
      }
    },
  };
}
