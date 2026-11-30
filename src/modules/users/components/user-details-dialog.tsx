"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  ResponsiveDialog, ResponsiveDialogBody, ResponsiveDialogClose,
  ResponsiveDialogContent, ResponsiveDialogDescription, ResponsiveDialogFooter,
  ResponsiveDialogHeader, ResponsiveDialogTitle, ResponsiveDialogTrigger,
} from "@/components/ui/responsive-dialog";
import { getUserDetailsAction } from "@/modules/users/server/user-details.actions";

type UserDetails = NonNullable<Awaited<ReturnType<typeof getUserDetailsAction>>>;
type DetailsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | { status: "ready"; user: UserDetails };

const roleLabels: Record<UserDetails["role"], string> = {
  SUPERADMIN: "Superadministrador",
  ADMIN: "Administrador",
  ADMIN_OPERATOR: "Administrador operativo",
  PSYCHOPEDAGOGY_TEACHER: "Docente de psicopedagogía",
  ADMIN_TEACHER: "Administrador docente",
  TEACHER: "Docente",
  PARENT: "Familia",
};

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0 space-y-1"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words [overflow-wrap:anywhere]">{children}</dd></div>;
}

export function UserDetailsDialog({ userId, name, email }: { userId: string; name: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DetailsState>({ status: "loading" });
  const request = useRef(0);

  async function loadDetails() {
    const currentRequest = ++request.current;
    setState({ status: "loading" });
    try {
      const user = await getUserDetailsAction(userId);
      if (currentRequest !== request.current) return;
      setState(user ? { status: "ready", user } : { status: "missing" });
    } catch {
      if (currentRequest === request.current) setState({ status: "error" });
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) void loadDetails();
    else ++request.current;
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogTrigger render={<button type="button" className="max-w-full break-words text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" aria-label={`Ver datos de ${name || email}`} />}>
        {name || email}
      </ResponsiveDialogTrigger>
      <ResponsiveDialogContent className="md:w-[min(calc(100vw-2rem),38rem)] [font-family:var(--font-montserrat)]">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Datos del usuario</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>Información de la cuenta. Solo lectura.</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          {state.status === "loading" ? <p role="status" className="text-muted-foreground">Cargando datos del usuario…</p> : null}
          {state.status === "error" ? <div role="alert" className="space-y-3"><p>No se pudieron cargar los datos del usuario.</p><Button type="button" variant="outline" onClick={() => void loadDetails()}>Reintentar</Button></div> : null}
          {state.status === "missing" ? <p role="status">Este usuario ya no está disponible.</p> : null}
          {state.status === "ready" ? <UserDetailsContent user={state.user} /> : null}
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter columns={1}>
          <ResponsiveDialogClose render={<Button type="button" variant="outline">Cerrar</Button>} />
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

export function UserDetailsContent({ user }: { user: UserDetails }) {
  const role = user.accessRole?.name ?? roleLabels[user.role];
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const initials = (user.name || user.email).trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <div className="space-y-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-semibold" aria-hidden="true">
          {user.image && failedImage !== user.image ? (
            // External account avatars retain their original host; no image proxy is required.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.image} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setFailedImage(user.image)} />
          ) : initials}
        </div>
        <div className="min-w-0"><p className="break-words font-semibold [overflow-wrap:anywhere]">{user.name || user.email}</p><p className="text-xs text-muted-foreground">{role}</p></div>
      </div>
      <section className="space-y-3" aria-label="Datos de la cuenta">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Datos de la cuenta</h3>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Detail label="Nombre">{user.name || "No informado"}</Detail>
          <Detail label="Email">{user.email}</Detail>
          <Detail label="Teléfono móvil">{user.phone || "No informado"}</Detail>
          <Detail label="Rol">{role}</Detail>
          <Detail label="Fecha de alta">{new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(user.createdAt))}</Detail>
        </dl>
      </section>
      {user.family ? <section className="space-y-3" aria-label="Vinculación"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Vinculación</h3><dl><Detail label="Familia">{user.family.name}</Detail></dl></section> : null}
    </div>
  );
}
