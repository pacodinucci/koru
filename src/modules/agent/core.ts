// Policy/service boundary. Runtime adapters must supply fresh actual identity.
import { agentDiagnostics, agentStage } from './diagnostics.ts';
import { isReadToolName, ReadToolError } from './read-tools/contracts.ts';
import type { ReadActor } from './read-tools/contracts.ts';
import type { ReadGateway } from './read-tools/gateway.ts';
import { validateFields } from './configuration.ts';
import type { PublishedIdentity } from './configuration.ts';
export const MODELS = ['gpt-4.1-mini', 'gpt-4.1', 'gpt-6-luna'] as const;
export const LIMITS = { bodyBytes: 4096, query: 200, results: 10, instructions: 8000, title: 200, content: 4000, knowledge: 10, corpus: 32000 } as const;
export type Settings = { enabled: boolean; model: string; instructions: string; version: number };
export const DEFAULT_SETTINGS: Settings = { enabled: false, model: 'gpt-4.1-mini', instructions: '', version: 0 };
export type Actor = { id: string; name: string; role: string; accessRoleId?: string | null; accessRoleActive?: boolean | null; permissionKeys?: readonly string[]; familyId?: string | null };
function readActor(actor: Actor): ReadActor {
  return { id: actor.id, name: actor.name, role: actor.role, familyId: actor.familyId ?? null, permissionKeys: actor.permissionKeys ?? [] };
}
export type Knowledge = { id: string; revision: number; title: string; content: string };
export type Document = { id: string; version: number; latestRevision: number; approvedRevision: number | null; title: string; content: string };
export type Post = { id: string; title: string; slug: string; excerpt: string };
export interface AgentRepository {
  getSettings(): Promise<Settings>;
  publishedIdentity?(): Promise<PublishedIdentity | null>;
  saveSettings(settings: Settings, expectedVersion: number): Promise<Settings>;
  approvedKnowledge(): Promise<Knowledge[]>;
  searchPublicPosts(query: string, limit: number): Promise<Post[]>;
  createKnowledge(title: string, content: string): Promise<Document>;
  mutateKnowledge(id: string, mutate: (document: Document) => Document): Promise<Document>;
}
export class AgentError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function invalid(): never { throw new AgentError(400, 'Solicitud inválida'); }
function integer(value: unknown, min = 1): asserts value is number { if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) >= 2147483647) invalid(); }
function text(value: unknown, max: number, empty = false): asserts value is string { if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) invalid(); }
function settingsValid(value: Settings) { if (typeof value.enabled !== 'boolean' || !MODELS.includes(value.model as typeof MODELS[number])) invalid(); text(value.instructions, LIMITS.instructions, true); integer(value.version, 0); }
function versionMatch(document: Document, version: number) { integer(version); if (document.version !== version) throw new AgentError(409, 'Conflicto de versión'); }
export class AgentService {
  private identity: () => Promise<Actor | null>;
  private repo: AgentRepository;
  private readGateway?: ReadGateway;
  constructor(identity: () => Promise<Actor | null>, repo: AgentRepository, readGateway?: ReadGateway) { this.identity = identity; this.repo = repo; this.readGateway = readGateway; }
  async authorize() {
    return agentStage('authentication', async () => {
      const actor = await this.identity();
      if (!actor) throw new AgentError(401, 'No autenticado');
      if (!['ADMIN', 'ADMIN_OPERATOR', 'ADMIN_TEACHER', 'SUPERADMIN'].includes(actor.role) || (actor.accessRoleId && actor.accessRoleActive !== true)) throw new AgentError(403, 'Acceso denegado');
      return actor;
    });
  }
  async bootstrap() {
    const actor = await this.authorize();
    const settings = await agentStage('settings', () => this.repo.getSettings()); settingsValid(settings);
    const knowledge: Knowledge[] = []; let used = 0;
    if (settings.enabled) for (const item of (await agentStage('approved_knowledge', () => this.repo.approvedKnowledge())).slice(0, LIMITS.knowledge)) {
      integer(item.revision); text(item.id, 128); text(item.title, LIMITS.title); text(item.content, LIMITS.content);
      used += item.title.length + item.content.length;
      if (used > LIMITS.corpus) break;
      knowledge.push({ id: item.id, revision: item.revision, title: item.title, content: item.content });
    }
    const published = settings.enabled && this.repo.publishedIdentity ? await agentStage('published_identity', () => this.repo.publishedIdentity!()) : null;
    if (published) { text(published.publication_id, 128); integer(published.revision); validateFields(published.fields); }
    return { ...(published ? { published_identity: { publication_id: published.publication_id, revision: published.revision, fields: published.fields } } : {}), actor: { id: actor.id.slice(0, 128), name: actor.name.slice(0, 200) }, settings: { enabled: settings.enabled, model: settings.model, instructions: settings.instructions, version: settings.version }, knowledge, ...(this.readGateway ? { capabilities: settings.enabled ? this.readGateway.capabilities(readActor(actor)) : [] } : {}) };
  }
  async tools(value: unknown) {
    const actor = await this.authorize();
    const input = exactObject(value, ['name', 'arguments']);
    if (typeof input.name === 'string' && isReadToolName(input.name) && this.readGateway) {
      const settings = await agentStage('settings', () => this.repo.getSettings()); settingsValid(settings);
      if (!settings.enabled) throw new AgentError(403, 'Agente deshabilitado');
      const name = input.name;
      return agentStage('tool_execution', () => this.readGateway!.execute(readActor(actor), name, input.arguments));
    }
    if (input.name !== 'search_public_posts') invalid();
    const args = exactObject(input.arguments, ['query', 'limit']); text(args.query, LIMITS.query); integer(args.limit);
    if (args.limit > LIMITS.results) invalid();
    const settings = await agentStage('settings', () => this.repo.getSettings()); settingsValid(settings);
    if (!settings.enabled) throw new AgentError(403, 'Agente deshabilitado');
    const query = args.query.trim(); const limit = args.limit;
    const items = (await agentStage('tool_execution', () => this.repo.searchPublicPosts(query, limit))).slice(0, args.limit).map(p => ({ id: p.id.slice(0, 128), title: p.title.slice(0, 200), slug: p.slug.slice(0, 200), excerpt: p.excerpt.replace(/<[^>]*>/g, '').slice(0, 500) }));
    return { status: 'ok' as const, items };
  }
  async saveSettings(value: Settings) { await this.authorize(); settingsValid(value); return this.repo.saveSettings({ enabled: value.enabled, model: value.model, instructions: value.instructions, version: value.version }, value.version); }
  async createKnowledge(title: string, content: string) { await this.authorize(); text(title, LIMITS.title); text(content, LIMITS.content); return this.repo.createKnowledge(title, content); }
  async editKnowledge(id: string, version: number, title: string, content: string) {
    await this.authorize(); text(id, 128); text(title, LIMITS.title); text(content, LIMITS.content);
    return this.repo.mutateKnowledge(id, d => { versionMatch(d, version); integer(d.latestRevision + 1); return { ...d, version: d.version + 1, latestRevision: d.latestRevision + 1, title, content }; });
  }
  async approveKnowledge(id: string, version: number, revision: number) {
    await this.authorize(); text(id, 128); integer(version); integer(revision);
    return this.repo.mutateKnowledge(id, d => {
      if (revision !== d.latestRevision) throw new AgentError(409, 'Conflicto de revisión');
      if (d.approvedRevision === revision) return d; // Retry of the same publication does not write or bump counters.
      versionMatch(d, version); return { ...d, approvedRevision: revision, version: d.version + 1 };
    });
  }
  async revokeKnowledge(id: string, version: number) {
    await this.authorize(); text(id, 128);
    return this.repo.mutateKnowledge(id, d => { versionMatch(d, version); return d.approvedRevision === null ? d : { ...d, approvedRevision: null, version: d.version + 1 }; });
  }
}
function exactObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) invalid();
  return value as Record<string, unknown>;
}
// JSON.parse alone loses duplicate keys. Parse bounded JSON while checking decoded object keys.
export function parseStrictJson(source: string): unknown {
  let i = 0;
  const ws = () => { while (/[\t\n\r ]/.test(source[i] ?? '') && i < source.length) i++; };
  function string(): string {
    const start = i++; let escaped = false;
    while (i < source.length) { const c = source[i++]; if (!escaped && c === '"') { try { return JSON.parse(source.slice(start, i)); } catch { invalid(); } } if (!escaped && c === '\\') escaped = true; else escaped = false; }
    return invalid();
  }
  function value(depth: number): unknown {
    if (depth > 8) invalid(); ws();
    if (source[i] === '"') return string();
    if (source[i] === '{') {
      i++; ws(); const result: Record<string, unknown> = Object.create(null);
      if (source[i] === '}') { i++; return result; }
      while (i < source.length) { ws(); if (source[i] !== '"') invalid(); const key = string(); if (Object.hasOwn(result, key)) invalid(); ws(); if (source[i++] !== ':') invalid(); result[key] = value(depth + 1); ws(); const end = source[i++]; if (end === '}') return result; if (end !== ',') invalid(); }
      invalid();
    }
    if (source[i] === '[') { i++; ws(); const result: unknown[] = []; if (source[i] === ']') { i++; return result; } while (i < source.length) { result.push(value(depth + 1)); ws(); const end = source[i++]; if (end === ']') return result; if (end !== ',') invalid(); } invalid(); }
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(source.slice(i));
    if (!token) invalid(); i += token[0].length; return JSON.parse(token[0]);
  }
  const result = value(0); ws(); if (i !== source.length) invalid(); return result;
}
async function body(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') invalid();
  const reader = request.body?.getReader(); if (!reader) invalid();
  let size = 0; const chunks: Uint8Array[] = [];
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > LIMITS.bodyBytes) { await reader.cancel(); throw new AgentError(413, 'Solicitud demasiado grande'); } chunks.push(value); } } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch (error) { if (error instanceof AgentError) throw error; return invalid(); }
}
export function createAgentHandlers(service: AgentService, diagnostics = agentDiagnostics) {
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'Vary': 'Cookie, Origin' } });
  const handle = async (op: () => Promise<unknown>) => { try { return json(await op()); } catch (error) { return json({ error: error instanceof AgentError || error instanceof ReadToolError ? error.message : 'Error interno' }, error instanceof AgentError || error instanceof ReadToolError ? error.status : 500); } };
  return {
    GET: (request?: Request) => diagnostics.request(request, 'bootstrap', () => handle(() => service.bootstrap())),
    POST: (request: Request) => diagnostics.request(request, 'tools', () => handle(async () => {
      if (request.headers.get('origin') !== new URL(request.url).origin) throw new AgentError(403, 'Origen inválido');
      return service.tools(await body(request));
    })),
  };
}
