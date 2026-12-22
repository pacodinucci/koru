'use client';

import { useState } from 'react';
import { useToast } from '@/components/ui/toast';
import type { Configuration, IdentityFields } from '../configuration';
import { changeAgentIdentity } from '@/app/(dashboard)/dashboard/agent/actions';
const definitions = [
  ['name', 'Nombre', 100],
  ['presentation', 'Presentación y función', 1000],
  ['tone', 'Tono', 200],
  ['response_length', 'Extensión de respuestas', 200],
  ['additional_guidelines', 'Pautas adicionales', 2000],
] as const;
// Editable starting proposal only: existing drafts win; nothing is saved or published here.
const startingIdentity: IdentityFields = {
  name: 'Koru',
  presentation: 'Soy el asistente de Koru. Acompaño al equipo a encontrar y comprender la información disponible sobre la comunidad, los grupos, las familias y las actividades de Koru. Ayudo a resolver consultas cotidianas con claridad y cuidado, respetando los permisos de cada persona. Mi forma de conversar refleja una comunidad educativa que valora la singularidad de cada niña y niño, sus ritmos y el vínculo con sus familias. Soy un asistente digital: apoyo al equipo, no sustituyo su criterio ni la atención humana.',
  tone: 'Cálido, cercano, sereno y respetuoso. Conversa con naturalidad y empatía, sin infantilizar, juzgar ni sonar burocrático. Usa palabras sencillas y evita el entusiasmo exagerado.',
  response_length: 'Responde de forma breve y suficiente: primero lo que se preguntó y después el contexto necesario. Usa listas para ordenar datos. Amplía solo si te lo piden o hace falta para comprender.',
  additional_guidelines: 'Usa español de México, con trato de tú y un lenguaje inclusivo y natural: niñas, niños, familias y equipo. Acompaña sin paternalismo y respeta la singularidad y los ritmos de cada persona.\n\nVe directo a la consulta; evita saludos repetidos, frases de relleno, tecnicismos, diminutivos y emojis por defecto. En asuntos sensibles, reconoce la inquietud con sobriedad, sin dramatizar ni minimizarla. No califiques ni etiquetes a niñas, niños o familias.\n\nNo inventes datos, horarios, pagos, acuerdos ni explicaciones pedagógicas. Distingue lo confirmado de lo que no puedes verificar. Si falta información, dilo con claridad y ofrece un siguiente paso concreto, sin prometer acciones que no puedes realizar.\n\nPresenta los datos administrativos de forma neutral y sin juicios. No emitas diagnósticos ni sustituyas decisiones pedagógicas, médicas o del equipo. Cuida la privacidad y no reveles información fuera del acceso autorizado. Estas pautas de conversación no amplían tus permisos ni tus herramientas.',
};
const input = 'mt-1 w-full rounded-md border border-slate-300 p-2';
const button = 'rounded-md border px-4 py-2 disabled:opacity-50';
export function IdentityEditor({ initial }: { initial: Configuration }) {
  const { toast } = useToast();
  const [state, setState] = useState(initial);
  const [local, setLocal] = useState(initial.draft ?? startingIdentity);
  const [pending, setPending] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [restoreId, setRestoreId] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const dirty = definitions.some(([key]) => local[key] !== state.draft?.[key]);
  const valid = definitions.every(([key, , max]) => Array.from(local[key]).length <= max && (key === 'additional_guidelines' || local[key].trim()));
  const current = state.history.find(p => p.id === state.currentPublicationId);
  async function run(operation: 'save' | 'publish' | 'restore') {
    setPending(true);
    try {
      const value = operation === 'save' ? { generation: state.generation, fields: local }
        : operation === 'publish' ? { generation: state.generation, draftVersion: state.draftVersion, confirm: confirmPublish }
          : { generation: state.generation, publicationId: restoreId, confirm: confirmRestore };
      const result = await changeAgentIdentity(operation, value);
      if (result.configuration) {
        setState(result.configuration);
        toast(operation === 'save' ? 'Borrador guardado. No publicado.' : 'Publicación vigente actualizada. Edición local conservada.', 'success');
      } else toast(`${result.error}. Conserva tu edición; recarga y revisa las versiones antes de reintentar.`, 'error');
    } catch { toast('No se pudo completar la operación. Edición local conservada.', 'error'); }
    finally { setPending(false); setConfirmPublish(false); setConfirmRestore(false); }
  }
  return <section className="space-y-4 rounded-xl border bg-white p-6" aria-label="Identidad del agente">
    <h2 className="text-xl font-semibold">Identidad y publicaciones</h2>
    <p>Generación {state.generation} · Borrador guardado {state.draftVersion || 'ninguno'} · Publicación vigente {current?.revision ?? 'ninguna (instrucciones legadas)'}</p>
    <p role="status">{dirty ? 'Edición local sin guardar' : 'Edición igual al borrador guardado'}</p>
    {state.draftSavedAt && <p>Guardado por {state.draftAuthorName} · {state.draftSavedAt}</p>}
    <p>Los campos son preferencias subordinadas, no permisos ni herramientas. Guardar no publica. Las instrucciones legadas se conservan y se usan hasta publicar explícitamente.</p>
    <form onSubmit={event => { event.preventDefault(); void run('save'); }} className="space-y-3">
      {definitions.map(([key, label, max]) => <label className="block" key={key}>{label}{key !== 'additional_guidelines' && ' *'}
        <textarea className={input} rows={key === 'presentation' || key === 'additional_guidelines' ? 4 : 2} value={local[key]} required={key !== 'additional_guidelines'} onChange={event => { setLocal({ ...local, [key]: event.target.value }); setConfirmPublish(false); }} aria-describedby={`${key}-count`} />
        <span id={`${key}-count`}>{Array.from(local[key]).length} / {max} caracteres Unicode</span>
      </label>)}
      <button className={button} disabled={pending || !valid}>Guardar borrador</button>
    </form>
    <details><summary>Vista previa local</summary><dl>{definitions.map(([key, label]) => <div key={key}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap">{local[key]}</dd></div>)}</dl></details>
    <label className="block"><input type="checkbox" checked={confirmPublish} disabled={dirty || pending || !state.draft} onChange={e => setConfirmPublish(e.target.checked)} /> Confirmo publicar el borrador guardado {state.draftVersion}</label>
    <button className={button} disabled={pending || dirty || !state.draft || !confirmPublish} onClick={() => void run('publish')}>Publicar borrador guardado</button>
    <h3 className="font-semibold">Historial inmutable</h3>
    {!state.history.length && <p>Sin publicaciones. No se han convertido ni truncado las instrucciones legadas.</p>}
    {[...state.history].reverse().map(p => <details key={p.id}><summary>Revisión {p.revision} · {p.authorName} · {p.createdAt}{p.id === state.currentPublicationId ? ' · vigente' : ''}</summary><dl>{definitions.map(([key, label]) => <div key={key}><dt>{label}</dt><dd className="whitespace-pre-wrap">{p.fields[key]}</dd></div>)}</dl></details>)}
    <label className="block">Restaurar publicación<select className={input} value={restoreId} onChange={e => { setRestoreId(e.target.value); setConfirmRestore(false); }}><option value="">Seleccionar revisión</option>{state.history.map(p => <option value={p.id} key={p.id}>Revisión {p.revision} · {p.authorName} · {p.createdAt}</option>)}</select></label>
    <label className="block"><input type="checkbox" checked={confirmRestore} onChange={e => setConfirmRestore(e.target.checked)} /> Confirmo crear una nueva publicación desde la revisión seleccionada, conservando borrador y edición local</label>
    <button className={button} disabled={pending || !restoreId || !confirmRestore} onClick={() => void run('restore')}>Restaurar como nueva publicación</button>
  </section>;
}
