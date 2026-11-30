"use client";

import { useRef, useState } from "react";
import { MailIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ResponsiveDialog, ResponsiveDialogBody, ResponsiveDialogContent,
  ResponsiveDialogDescription, ResponsiveDialogFooter, ResponsiveDialogHeader,
  ResponsiveDialogTitle, ResponsiveDialogTrigger,
} from "@/components/ui/responsive-dialog";
import { sendUserEmailAction, type UserEmailResult } from "@/modules/users/server/user-email.actions";

type Recipient = { id: string; name: string; email: string; role: string };
const teacherRoles = new Set(["TEACHER", "ADMIN_TEACHER", "PSYCHOPEDAGOGY_TEACHER"]);

export function UserEmailDialog({ users }: { users: Recipient[] }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [buttonTarget, setButtonTarget] = useState("none");
  const [buttonLabel, setButtonLabel] = useState("Actualizar mis datos");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<UserEmailResult | null>(null);
  const sending = useRef(false);
  const query = search.trim().toLowerCase();
  const visible = users.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(query));
  const recipients = users.filter((user) => selected.includes(user.id));

  function selectGroup(group: "all" | "teachers" | "families") {
    const ids = users.filter((user) => group === "all" || (group === "teachers" ? teacherRoles.has(user.role) : user.role === "PARENT")).map((user) => user.id);
    setSelected((current) => [...new Set([...current, ...ids])]);
  }

  function changeOpen(next: boolean) {
    if (sending.current) return;
    setOpen(next);
    setConfirming(false);
  }

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setResult(null);
    const accepted: string[] = [];
    const failed: string[] = [];
    try {
      // Keep each server request bounded while allowing selection of every user.
      for (let offset = 0; offset < selected.length; offset += 50) {
        const data = new FormData();
        selected.slice(offset, offset + 50).forEach((id) => data.append("userIds", id));
        data.set("subject", subject);
        data.set("message", message);
        data.set("buttonTarget", buttonTarget);
        data.set("buttonLabel", buttonTarget === "none" ? "" : buttonLabel);
        const result = await sendUserEmailAction(data);
        accepted.push(...result.sentIds);
        failed.push(...result.failedIds);
        // Remove accepted recipients immediately, even if a later batch fails.
        setSelected((ids) => ids.filter((id) => !result.sentIds.includes(id)));
        if (result.status === "error" && !result.failedIds.length) {
          setResult({ ...result, status: accepted.length ? "partial" : "error", sentIds: accepted, failedIds: failed });
          return;
        }
      }
      setResult({
        status: failed.length ? (accepted.length ? "partial" : "error") : "success",
        message: failed.length
          ? `${accepted.length} aceptados por el proveedor; ${failed.length} no se pudieron enviar. Revisá el historial de emails antes de reintentar.`
          : `${accepted.length} emails aceptados por el proveedor. Esto no confirma la entrega en la bandeja de entrada.`,
        sentIds: accepted, failedIds: failed,
      });
      if (!failed.length) {
        setSubject("");
        setMessage("");
        setButtonTarget("none");
        setButtonLabel("Actualizar mis datos");
      }
    } catch {
      setResult({ status: accepted.length ? "partial" : "error", message: "No se pudo confirmar el resultado del envío. Revisá el historial de emails antes de reintentar para evitar duplicados.", sentIds: accepted, failedIds: failed });
    } finally {
      sending.current = false;
      setPending(false);
      setConfirming(false);
    }
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={changeOpen}>
      <ResponsiveDialogTrigger render={<Button type="button" variant="outline" disabled={!users.length} />}>
        <MailIcon className="size-4" />Enviar email
      </ResponsiveDialogTrigger>
      <ResponsiveDialogContent showCloseButton={!pending} className="md:w-[min(calc(100vw-2rem),42rem)] [font-family:var(--font-montserrat)]">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{confirming ? "Confirmar envío" : "Enviar email"}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>Seleccioná grupos completos o usuarios individuales. Cada destinatario recibe un correo individual.</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          {result ? <p role={result.status === "success" ? "status" : "alert"} className="mb-4 rounded-lg border p-3">{result.message}</p> : null}
          {confirming ? (
            <div className="space-y-4">
              <p>Vas a enviar este email a {recipients.length} usuarios:</p>
              <ul className="max-h-40 space-y-1 overflow-y-auto break-words">{recipients.map((user) => <li key={user.id}>{user.name} — {user.email}</li>)}</ul>
              <p className="break-words font-semibold">{subject}</p>
              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message}</p>
              {buttonTarget !== "none" ? <div className="space-y-2 rounded-lg border p-3"><span className="inline-block rounded-lg bg-primary px-4 py-2 text-primary-foreground">{buttonLabel}</span><p className="text-sm text-muted-foreground">Destino: {buttonTarget === "profile" ? "Mis datos — cada persona edita su propio teléfono después de iniciar sesión." : "Página de inicio de Koru."}</p></div> : null}
              <p className="text-sm text-muted-foreground">El envío no se puede deshacer.</p>
            </div>
          ) : (
            <form id="user-email-form" className="space-y-4" onSubmit={(event) => { event.preventDefault(); setResult(null); setConfirming(true); }}>
              <fieldset className="space-y-2">
                <legend className="mb-2 font-medium">Destinatarios ({selected.length} seleccionados)</legend>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Seleccionar destinatarios por grupo">
                  <Button type="button" variant="outline" onClick={() => selectGroup("all")}>Todos</Button>
                  <Button type="button" variant="outline" onClick={() => selectGroup("teachers")}>Docentes</Button>
                  <Button type="button" variant="outline" onClick={() => selectGroup("families")}>Familias</Button>
                  <Button type="button" variant="ghost" disabled={!selected.length} onClick={() => setSelected([])}>Limpiar selección</Button>
                </div>
                <p className="text-xs text-muted-foreground">Los grupos se suman a la selección completa, aunque haya una búsqueda activa. Podés desmarcar usuarios individualmente.</p>
                <label htmlFor="email-recipient-search" className="sr-only">Buscar destinatarios</label>
                <Input id="email-recipient-search" placeholder="Buscar por nombre o email" value={search} onChange={(event) => setSearch(event.target.value)} />
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
                  {visible.map((user) => <label key={user.id} className="flex min-w-0 items-start gap-2 rounded p-2 hover:bg-muted">
                    <input type="checkbox" className="mt-1" checked={selected.includes(user.id)} onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, user.id] : ids.filter((id) => id !== user.id))} />
                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">{user.name || user.email}<span className="block text-xs text-muted-foreground">{user.email}</span></span>
                  </label>)}
                  {!visible.length ? <p className="p-2 text-muted-foreground">No encontramos usuarios.</p> : null}
                </div>
              </fieldset>
              <div className="space-y-1"><label htmlFor="user-email-subject" className="font-medium">Asunto</label><Input id="user-email-subject" required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} /></div>
              <div className="space-y-1"><label htmlFor="user-email-message" className="font-medium">Mensaje</label><textarea id="user-email-message" required maxLength={10000} rows={7} className="w-full rounded-lg border bg-background p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring" value={message} onChange={(event) => setMessage(event.target.value)} /></div>
              <fieldset className="space-y-3 rounded-lg border p-3">
                <legend className="px-1 font-medium">Botón opcional en el email</legend>
                <div className="space-y-1"><label htmlFor="email-button-target">Destino del botón</label><select id="email-button-target" className="w-full rounded-lg border bg-background p-2" value={buttonTarget} onChange={(event) => setButtonTarget(event.target.value)}><option value="none">Sin botón</option><option value="profile">Mis datos (actualizar teléfono)</option><option value="home">Inicio de Koru</option></select></div>
                {buttonTarget !== "none" ? <><div className="space-y-1"><label htmlFor="email-button-label">Texto del botón</label><Input id="email-button-label" required maxLength={80} value={buttonLabel} onChange={(event) => setButtonLabel(event.target.value)} /></div><p className="text-xs text-muted-foreground">El enlace lleva a Koru. Mis datos requiere iniciar sesión y solo permite editar el teléfono de la cuenta que ingresa.</p></> : null}
              </fieldset>
            </form>
          )}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={() => confirming ? setConfirming(false) : changeOpen(false)}>{confirming ? "Volver a editar" : "Cerrar"}</Button>
          {confirming ? <Button type="button" disabled={pending} onClick={() => void send()}>{pending ? "Enviando…" : "Confirmar envío"}</Button> : <Button type="submit" form="user-email-form" disabled={!selected.length || !subject.trim() || !message.trim() || (buttonTarget !== "none" && !buttonLabel.trim())}>Revisar envío</Button>}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
