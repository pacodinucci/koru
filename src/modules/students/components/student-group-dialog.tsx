"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
} from "@/components/ui/responsive-dialog";
import { updateStudentGroupAction } from "@/modules/students/server/student.actions";

export function StudentGroupDialog({ studentId, studentName, currentGroupId, groups }: {
  studentId: string;
  studentName: string;
  currentGroupId: string;
  groups: { id: string; name: string }[];
}) {
  const router = useRouter();
  const selectId = useId();
  const [open, setOpen] = useState(false);
  const [groupId, setGroupId] = useState(currentGroupId);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const hasSelection = groups.some((group) => group.id === groupId);

  function onOpenChange(value: boolean) {
    if (pending) return;
    if (value) {
      setGroupId(currentGroupId);
      setError("");
    }
    setOpen(value);
  }

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !hasSelection || groupId === currentGroupId) return;
    setError("");
    startTransition(async () => {
      try {
        const result = await updateStudentGroupAction({ studentId, groupId });
        if (!result.ok) {
          setError(result.error || "No se pudo guardar el grupo.");
          return;
        }
        setOpen(false);
        router.refresh();
      } catch {
        setError("No se pudo guardar el grupo. Intentá de nuevo.");
      }
    });
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Editar grupo" />}>
        <Pencil className="size-3.5" />
      </ResponsiveDialogTrigger>
      <ResponsiveDialogContent className="md:w-[min(calc(100vw-2rem),28rem)] [font-family:var(--font-montserrat)]" showCloseButton={!pending}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>Editar grupo</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>Seleccioná el grupo al que pertenece {studentName}.</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <form onSubmit={save} className="flex min-h-0 flex-col">
          <ResponsiveDialogBody className="space-y-3">
            <label htmlFor={selectId} className="block text-sm font-medium">Grupo</label>
            <select
              id={selectId}
              value={hasSelection ? groupId : ""}
              onChange={(event) => setGroupId(event.target.value)}
              disabled={pending || groups.length === 0}
              required
              className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="" disabled>Seleccioná un grupo</option>
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
            {groups.length === 0 ? <p className="text-sm text-muted-foreground">No hay grupos disponibles.</p> : null}
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" disabled={pending || !hasSelection || groupId === currentGroupId}>
              {pending ? "Guardando…" : "Guardar cambios"}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
