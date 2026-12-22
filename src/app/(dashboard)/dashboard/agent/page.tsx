import { AgentEventToast } from '@/modules/agent/components/event-toast';
import { AgentAdminTabs } from '@/modules/agent/components/admin-tabs';
import { IdentityEditor } from '@/modules/agent/components/identity-editor';
import { redirect } from 'next/navigation';
import { getActualAuthenticatedUser } from '@/modules/auth/server/auth-guards';
import { DashboardShell } from '@/modules/dashboard/components/dashboard-shell';
import { getAgentAdminView } from '@/modules/agent/server';
import { AgentError, LIMITS, MODELS } from '@/modules/agent/core';
import { saveAgentSettings, createAgentKnowledge, editAgentKnowledge, approveAgentKnowledge, revokeAgentKnowledge } from './actions';

export const dynamic = 'force-dynamic';
const input = 'mt-1 w-full rounded-md border border-slate-300 bg-white p-2';
const button = 'rounded-md bg-[var(--brand-600)] px-4 py-2 text-white disabled:opacity-50';
const section = 'space-y-4 rounded-xl border border-slate-200 bg-white p-6';

export default async function AgentPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  let view;
  try { view = await getAgentAdminView(); } catch (error) {
    if (error instanceof AgentError) redirect('/dashboard?error=forbidden');
    throw error;
  }
  const user = await getActualAuthenticatedUser();
  if (!user) redirect('/sign-in');
  const { settings, knowledge } = view;
  const query = await searchParams;
  const knownErrors = ['Solicitud inválida', 'Conflicto de versión', 'Conflicto de revisión', 'Confirma la revisión exacta', 'Conocimiento no encontrado', 'No se pudo completar la operación', 'Acceso denegado', 'No autenticado'];
  return <DashboardShell userEmail={user.email} userRole={user.role} userPermissions={user.permissionKeys} breadcrumbPage="Agente">
    <div className="mx-auto max-w-4xl space-y-6">
      <header><h1 className="text-2xl font-semibold">Administración del agente</h1><p className="mt-2 text-slate-600">Consultas por terminal según tus permisos de alumnos, familias y calendario. Sin WhatsApp ni operaciones de escritura. No ingreses credenciales ni datos sensibles en las instrucciones.</p></header>
      <AgentEventToast saved={Boolean(query.saved)} error={query.error ? (knownErrors.includes(query.error) ? query.error : 'No se pudo completar la operación') : undefined} />
      <AgentAdminTabs
        identity={<IdentityEditor initial={view.configuration} />}
        settings={<section className={section}>
        <h2 className="text-xl font-semibold">Configuración · versión {settings.version}</h2>
        <form action={saveAgentSettings} className="space-y-4">
          <input type="hidden" name="version" value={settings.version} />
          <label className="flex gap-2"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> Habilitar agente</label>
          <label className="block">Modelo<select name="model" defaultValue={settings.model} className={input}>{MODELS.map(model => <option key={model}>{model}</option>)}</select></label>
          <label className="block">Instrucciones (máximo {LIMITS.instructions} caracteres)<textarea name="instructions" defaultValue={settings.instructions} maxLength={LIMITS.instructions} rows={6} className={input} /></label>
          <p className="text-sm text-slate-600">Deshabilitar bloquea herramientas y no entrega conocimiento al terminal. No cancela una respuesta que ya esté en curso.</p>
          <button className={button}>Guardar configuración</button>
        </form>
      </section>}
        knowledge={<>
      <section className={section}>
        <h2 className="text-xl font-semibold">Crear borrador de conocimiento</h2>
        <p className="text-sm text-slate-600">Guardar no publica. Revisa el contenido y confirma su revisión exacta para autorizarlo. Las revisiones anteriores son inmutables.</p>
        <form action={createAgentKnowledge} className="space-y-4">
          <label className="block">Título<input name="title" required maxLength={LIMITS.title} className={input} /></label>
          <label className="block">Contenido<textarea name="content" required maxLength={LIMITS.content} rows={4} className={input} /></label>
          <button className={button}>Crear borrador</button>
        </form>
      </section>
      <section className="space-y-4" aria-label="Conocimiento">
        <h2 className="text-xl font-semibold">Conocimiento · últimos 100 documentos</h2>
        <p className="text-sm text-slate-600">El runtime recibe hasta {LIMITS.knowledge} documentos aprobados y {LIMITS.corpus} caracteres de título + contenido en total. Editar un borrador no reemplaza la revisión aprobada.</p>
        {knowledge.length === 0 && <p>No hay documentos.</p>}
        {knowledge.map(document => {
          const latest = document.revisions[0]; if (!latest) return null;
          return <article className={section} key={document.id}>
            <h3 className="font-semibold">{latest.title}</h3>
            <p className="text-sm text-slate-600">Revisión actual: {document.latestRevision} · Aprobada: {document.approvedRevision ?? 'ninguna'} · Versión de control: {document.version}</p>
            <form action={editAgentKnowledge} className="space-y-3">
              <input type="hidden" name="id" value={document.id} /><input type="hidden" name="version" value={document.version} />
              <label className="block">Título<input name="title" defaultValue={latest.title} required maxLength={LIMITS.title} className={input} /></label>
              <label className="block">Contenido de revisión {latest.revision}<textarea name="content" defaultValue={latest.content} required maxLength={LIMITS.content} rows={5} className={input} /></label>
              <button className={button}>Guardar nueva revisión de borrador</button>
            </form>
            <form action={approveAgentKnowledge} className="space-y-3 border-t pt-4">
              <input type="hidden" name="id" value={document.id} /><input type="hidden" name="version" value={document.version} /><input type="hidden" name="revision" value={latest.revision} />
              <p className="text-sm">Se aprueba el contenido guardado de la revisión {latest.revision}, no las ediciones sin guardar del formulario anterior.</p>
              <label className="flex gap-2"><input type="checkbox" name="confirm" required /> Confirmo que revisé y autorizo exactamente la revisión {latest.revision}</label>
              <button className={button}>Aprobar revisión {latest.revision}</button>
            </form>
            {document.approvedRevision !== null && <form action={revokeAgentKnowledge}>
              <input type="hidden" name="id" value={document.id} /><input type="hidden" name="version" value={document.version} />
              <button className="rounded-md border border-red-300 px-4 py-2 text-red-800">Revocar publicación</button>
            </form>}
          </article>;
        })}
      </section>
        </>}
      />
    </div>
  </DashboardShell>;
}
