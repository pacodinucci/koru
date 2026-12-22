'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { AgentError } from '@/modules/agent/core';
import { configurationService, agentService, adminError } from '@/modules/agent/server';

function field(form: FormData, key: string) {
  const values = form.getAll(key);
  if (values.length !== 1 || typeof values[0] !== 'string') throw new AgentError(400, 'Solicitud inválida');
  return values[0];
}
function number(form: FormData, key: string) {
  const value = field(form, key);
  if (!/^(0|[1-9]\d{0,9})$/.test(value)) throw new AgentError(400, 'Solicitud inválida');
  return Number(value);
}
async function perform(operation: () => Promise<unknown>) {
  let error: string | null = null;
  try { await agentService.authorize(); await operation(); } catch (caught) { error = adminError(caught); }
  if (!error) revalidatePath('/dashboard/agent');
  redirect(error ? `/dashboard/agent?error=${encodeURIComponent(error)}` : '/dashboard/agent?saved=1');
}
export async function changeAgentIdentity(operation: 'save' | 'publish' | 'restore', value: unknown) {
  try {
    // Do not redirect: local editor contents must survive restoration and conflicts.
    await agentService.authorize();
    if (!['save', 'publish', 'restore'].includes(operation)) throw new AgentError(400, 'Solicitud inválida');
    const configuration = await configurationService[operation](value);
    revalidatePath('/dashboard/agent');
    return { configuration, error: null };
  } catch (error) { return { configuration: null, error: adminError(error) }; }
}
export async function saveAgentSettings(form: FormData) {
  await perform(() => {
    const enabled = form.getAll('enabled');
    if (enabled.length > 1 || (enabled.length === 1 && enabled[0] !== 'on')) throw new AgentError(400, 'Solicitud inválida');
    return agentService.saveSettings({ enabled: enabled.length === 1, model: field(form, 'model'), instructions: field(form, 'instructions'), version: number(form, 'version') });
  });
}
export async function createAgentKnowledge(form: FormData) {
  await perform(() => agentService.createKnowledge(field(form, 'title'), field(form, 'content')));
}
export async function editAgentKnowledge(form: FormData) {
  await perform(() => agentService.editKnowledge(field(form, 'id'), number(form, 'version'), field(form, 'title'), field(form, 'content')));
}
export async function approveAgentKnowledge(form: FormData) {
  await perform(() => {
    if (field(form, 'confirm') !== 'on') throw new AgentError(400, 'Confirma la revisión exacta');
    return agentService.approveKnowledge(field(form, 'id'), number(form, 'version'), number(form, 'revision'));
  });
}
export async function revokeAgentKnowledge(form: FormData) {
  await perform(() => agentService.revokeKnowledge(field(form, 'id'), number(form, 'version')));
}
