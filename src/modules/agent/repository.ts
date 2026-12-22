import type { PrismaClient } from '@prisma/client';
import { AgentError, DEFAULT_SETTINGS, LIMITS } from './core.ts';
import type { AgentRepository, Document, Settings } from './core.ts';

const conflict = () => new AgentError(409, 'Conflicto de versión');
function translate(error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error && ['P2002', 'P2034'].includes(String(error.code))) throw conflict();
  throw error;
}
export function createAgentRepository(db: PrismaClient): AgentRepository {
  return {
    async publishedIdentity() {
      const rows = await db.$queryRaw<Array<{ publication_id: string; revision: number; fields: import('./configuration.ts').IdentityFields }>>`SELECT p.id AS publication_id, p.revision, p.fields FROM "AgentIdentityState" s JOIN "AgentIdentityPublication" p ON p.id = s."currentPublicationId" WHERE s.id = 'default'`;
      return rows[0] ?? null;
    },
    async getSettings() {
      const row = await db.agentSettings.findUnique({ where: { id: 'default' } });
      return row ? { enabled: row.enabled, model: row.model, instructions: row.instructions, version: row.version } : { ...DEFAULT_SETTINGS };
    },
    async saveSettings(settings, expectedVersion) {
      const next: Settings = { ...settings, version: expectedVersion + 1 };
      try {
        if (expectedVersion === 0) await db.agentSettings.create({ data: { id: 'default', ...next } });
        else {
          const changed = await db.agentSettings.updateMany({ where: { id: 'default', version: expectedVersion }, data: next });
          if (changed.count !== 1) throw conflict();
        }
        return next;
      } catch (error) { return translate(error); }
    },
    async approvedKnowledge() {
      const rows = await db.agentKnowledge.findMany({
        where: { approvedRevision: { not: null } }, orderBy: { id: 'asc' }, take: LIMITS.knowledge,
        select: { id: true, approved: { select: { revision: true, title: true, content: true } } },
      });
      return rows.flatMap(row => row.approved ? [{ id: row.id, ...row.approved }] : []);
    },
    async searchPublicPosts(query, limit) {
      return db.blogPost.findMany({
        where: { status: 'PUBLISHED', visibility: 'PUBLIC', publishedAt: { lte: new Date() }, OR: [{ title: { contains: query, mode: 'insensitive' } }, { excerpt: { contains: query, mode: 'insensitive' } }] },
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: limit,
        select: { id: true, title: true, slug: true, excerpt: true },
      });
    },
    async createKnowledge(title, content) {
      const row = await db.agentKnowledge.create({ data: { revisions: { create: { revision: 1, title, content } } } });
      return { id: row.id, version: row.version, latestRevision: row.latestRevision, approvedRevision: row.approvedRevision, title, content };
    },
    async mutateKnowledge(id, mutate) {
      try {
        return await db.$transaction(async tx => {
          const row = await tx.agentKnowledge.findUnique({ where: { id }, include: { revisions: { orderBy: { revision: 'desc' }, take: 1 } } });
          if (!row) throw new AgentError(404, 'Conocimiento no encontrado');
          const latest = row.revisions[0];
          if (!latest || latest.revision !== row.latestRevision) throw new Error('Invalid knowledge history');
          const old: Document = { id, version: row.version, latestRevision: row.latestRevision, approvedRevision: row.approvedRevision, title: latest.title, content: latest.content };
          const next = mutate(old);
          if (next.version === old.version) return old;
          // CAS and revision insert share a transaction: losing edits cannot append history.
          const changed = await tx.agentKnowledge.updateMany({ where: { id, version: old.version }, data: { version: next.version, latestRevision: next.latestRevision, approvedRevision: next.approvedRevision } });
          if (changed.count !== 1) throw conflict();
          if (next.latestRevision > old.latestRevision) await tx.agentKnowledgeRevision.create({ data: { knowledgeId: id, revision: next.latestRevision, title: next.title, content: next.content } });
          return next;
        }, { isolationLevel: 'Serializable' });
      } catch (error) { return translate(error); }
    },
  };
}
