import { randomUUID } from 'node:crypto';
import { AgentError } from './core.ts';
import type { Actor } from './core.ts';
export const IDENTITY_LIMITS = { name: 100, presentation: 1000, tone: 200, response_length: 200, additional_guidelines: 2000 } as const;
export type IdentityFields = Record<keyof typeof IDENTITY_LIMITS, string>;
export type Publication = { id: string; revision: number; fields: IdentityFields; authorId: string; authorName: string; createdAt: string };
export type Configuration = { generation: number; draftVersion: number; draft: IdentityFields | null; draftAuthorId: string | null; draftAuthorName: string | null; draftSavedAt: string | null; currentPublicationId: string | null; history: Publication[] };
export type PublishedIdentity = { publication_id: string; revision: number; fields: IdentityFields };
export interface ConfigurationRepository {
  read(): Promise<Configuration>;
  change(expected: number, mutate: (state: Configuration) => Configuration): Promise<Configuration>;
}
export function emptyConfiguration(): Configuration {
  return { generation: 0, draftVersion: 0, draft: null, draftAuthorId: null, draftAuthorName: null, draftSavedAt: null, currentPublicationId: null, history: [] };
}
function invalid(): never { throw new AgentError(400, 'Solicitud inválida'); }
export function validateFields(value: unknown): asserts value is IdentityFields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).length !== Object.keys(IDENTITY_LIMITS).length) invalid();
  for (const [key, max] of Object.entries(IDENTITY_LIMITS)) {
    const text = fields[key];
    if (typeof text !== 'string' || Array.from(text).length > max || (key !== 'additional_guidelines' && !text.trim())) invalid();
  }
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) invalid();
  return value as Record<string, unknown>;
}
function counter(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) >= 2147483646) invalid();
}
export class ConfigurationService {
  private authorize: () => Promise<Actor>;
  private repo: ConfigurationRepository;
  constructor(authorize: () => Promise<Actor>, repo: ConfigurationRepository) { this.authorize = authorize; this.repo = repo; }
  async view() { await this.authorize(); return this.repo.read(); }
  async save(value: unknown) {
    const actor = await this.authorize();
    const input = object(value, ['generation', 'fields']); counter(input.generation); validateFields(input.fields);
    const fields = structuredClone(input.fields);
    return this.repo.change(input.generation, state => ({ ...state, generation: state.generation + 1, draftVersion: state.draftVersion + 1, draft: fields, draftAuthorId: actor.id, draftAuthorName: actor.name, draftSavedAt: new Date().toISOString() }));
  }
  async publish(value: unknown) {
    const actor = await this.authorize();
    const input = object(value, ['generation', 'draftVersion', 'confirm']); counter(input.generation); counter(input.draftVersion);
    if (input.confirm !== true) throw new AgentError(400, 'Confirma la publicación');
    return this.repo.change(input.generation, state => {
      if (!state.draft || state.draftVersion !== input.draftVersion) throw new AgentError(409, 'Conflicto de versión');
      validateFields(state.draft);
      return this.append(state, state.draft, actor);
    });
  }
  async restore(value: unknown) {
    const actor = await this.authorize();
    const input = object(value, ['generation', 'publicationId', 'confirm']); counter(input.generation);
    if (input.confirm !== true) throw new AgentError(400, 'Confirma la restauración');
    if (typeof input.publicationId !== 'string' || !input.publicationId || input.publicationId.length > 128) invalid();
    return this.repo.change(input.generation, state => {
      const previous = state.history.find(p => p.id === input.publicationId);
      if (!previous) throw new AgentError(404, 'Publicación no encontrada');
      validateFields(previous.fields);
      return this.append(state, previous.fields, actor);
    });
  }
  private append(state: Configuration, fields: IdentityFields, actor: Actor): Configuration {
    const publication = { id: randomUUID(), revision: state.history.length + 1, fields: structuredClone(fields), authorId: actor.id, authorName: actor.name, createdAt: new Date().toISOString() };
    return { ...state, generation: state.generation + 1, currentPublicationId: publication.id, history: [...state.history, publication] };
  }
}
