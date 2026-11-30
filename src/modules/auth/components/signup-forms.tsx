"use client";

import Image from "next/image";
import { useActionState, useState } from "react";

import { MOBILE_PHONE_HELP } from "@/modules/auth/lib/mobile-phone";
import type { SignupState } from "@/modules/auth/lib/signup-state";
import { signUpAction, signUpGoogleAction } from "@/modules/auth/server/auth-actions";

const inputClass = "h-12 w-full rounded-2xl border border-[#dce4b8] bg-white px-4 text-sm text-[#1f2610] outline-none transition placeholder:text-[#98a278] focus:border-[var(--complement-700)] focus:ring-4 focus:ring-[var(--complement-700)]/20";
const initialState: SignupState = { error: null };

function MobilePhoneField({ id, value, onChange, error, required }: { id: string; value: string; onChange: (value: string) => void; error?: string; required: boolean }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-semibold text-[#2f3716]">Teléfono móvil{required ? " *" : ""}</label>
      <input id={id} name="phone" type="tel" autoComplete="tel" required={required} maxLength={80} placeholder="+52 55 1234 5678" value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`} className={inputClass} />
      <p id={`${id}-help`} className="text-xs text-[#596440]">{MOBILE_PHONE_HELP}</p>
      {error ? <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export function SignupForms({ invitationToken, existingAccount = false }: { invitationToken: string; existingAccount?: boolean }) {
  const [emailState, emailAction, emailPending] = useActionState(signUpAction, initialState);
  const [googleState, googleAction, googlePending] = useActionState(signUpGoogleAction, initialState);
  const [values, setValues] = useState({ name: "", email: "", password: "", confirmPassword: "", phone: "" });
  const update = (key: keyof typeof values, value: string) => setValues((previous) => ({ ...previous, [key]: value }));
  const pending = emailPending || googlePending;

  return (
    <>
      <form action={googleAction} className="mb-5 space-y-4">
        <input type="hidden" name="invitationToken" value={invitationToken} />
        {!existingAccount ? <MobilePhoneField id="google-phone" value={values.phone} onChange={(value) => update("phone", value)} error={googleState.fieldErrors?.phone} required /> : null}
        {googleState.error ? <p role="alert" className="text-sm text-destructive">{googleState.error}</p> : null}
        <button disabled={pending} type="submit" className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[#dce4b8] bg-white px-4 text-sm font-semibold text-[#2f3716] transition hover:bg-[#f7f9ef] disabled:opacity-50">
          <span>Continuar con</span><Image src="/assets/google.svg" alt="Google" width={16} height={16} />
        </button>
      </form>
      <div className="mb-5 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.2em] text-[#8b9472]"><span className="h-px flex-1 bg-[#dce4b8]" />o<span className="h-px flex-1 bg-[#dce4b8]" /></div>
      <form action={emailAction} className="space-y-5">
        <input type="hidden" name="invitationToken" value={invitationToken} />
        <div className="space-y-2">
          <label htmlFor="name" className="text-sm font-semibold text-[#2f3716]">Nombre</label>
          <input id="name" name="name" type="text" required minLength={2} maxLength={80} autoComplete="name" value={values.name} onChange={(event) => update("name", event.target.value)} className={inputClass} />
        </div>
        <div className="space-y-2">
          <label htmlFor="email" className="text-sm font-semibold text-[#2f3716]">Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" value={values.email} onChange={(event) => update("email", event.target.value)} className={inputClass} />
        </div>
        {!existingAccount ? <MobilePhoneField id="email-phone" value={values.phone} onChange={(value) => update("phone", value)} error={emailState.fieldErrors?.phone} required /> : null}
        <div className="space-y-2">
          <label htmlFor="password" className="text-sm font-semibold text-[#2f3716]">Contraseña</label>
          <input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" value={values.password} onChange={(event) => update("password", event.target.value)} className={inputClass} />
        </div>
        <div className="space-y-2">
          <label htmlFor="confirmPassword" className="text-sm font-semibold text-[#2f3716]">Confirmar contraseña</label>
          <input id="confirmPassword" name="confirmPassword" type="password" required minLength={8} autoComplete="new-password" value={values.confirmPassword} onChange={(event) => update("confirmPassword", event.target.value)} className={inputClass} />
        </div>
        {emailState.error ? <p role="alert" className="text-sm text-destructive">{emailState.error}</p> : null}
        <button disabled={pending} type="submit" className="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[var(--complement-900)] px-4 text-sm font-semibold text-white transition hover:bg-[var(--complement-800)] disabled:opacity-50">{emailPending ? "Procesando…" : "Crear usuario"}</button>
      </form>
    </>
  );
}
