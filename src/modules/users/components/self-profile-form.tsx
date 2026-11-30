"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MOBILE_PHONE_HELP } from "@/modules/auth/lib/mobile-phone";
import { updateMyPhoneAction } from "@/modules/users/server/self-profile.actions";

export function SelfProfileForm({ name, email, phone }: { name: string; email: string; phone: string | null }) {
  const [value, setValue] = useState(phone ?? "");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof updateMyPhoneAction>> | null>(null);
  const saving = useRef(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setResult(null);
    const data = new FormData();
    data.set("phone", value);
    try {
      setResult(await updateMyPhoneAction(data));
    } catch {
      setResult({ status: "error", message: "No se pudo confirmar el guardado. Revisá tu conexión e intentá nuevamente." });
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return <form onSubmit={(event) => void submit(event)} className="space-y-5">
    <dl className="space-y-3"><div><dt className="text-sm text-muted-foreground">Nombre</dt><dd className="break-words">{name}</dd></div><div><dt className="text-sm text-muted-foreground">Email</dt><dd className="break-all">{email}</dd></div></dl>
    <div className="space-y-2"><label htmlFor="my-phone" className="font-medium">Teléfono móvil</label><Input id="my-phone" name="phone" type="tel" autoComplete="tel" required maxLength={80} value={value} disabled={pending} onChange={(event) => setValue(event.target.value)} aria-describedby="my-phone-help" /><p id="my-phone-help" className="text-sm text-muted-foreground">{MOBILE_PHONE_HELP} Ejemplo: +52 55 1234 5678.</p></div>
    {result ? <p role={result.status === "error" ? "alert" : "status"}>{result.message}</p> : null}
    <Button type="submit" disabled={pending}>{pending ? "Guardando…" : "Guardar teléfono"}</Button>
  </form>;
}
