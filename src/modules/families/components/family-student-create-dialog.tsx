"use client";

import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ResponsiveDialog, ResponsiveDialogBody, ResponsiveDialogContent,
  ResponsiveDialogDescription, ResponsiveDialogHeader, ResponsiveDialogTitle, ResponsiveDialogTrigger,
} from "@/components/ui/responsive-dialog";
import { createFamilyStudentAction, type CreateFamilyStudentState } from "@/modules/families/server/family-students.actions";

type Props = { familyId: string; groups: { id: string; name: string }[] };

function StudentCreationDialog({ familyId, groups, onClose }: Props & { onClose: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (previousState: CreateFamilyStudentState, data: FormData) => {
    const result = await createFamilyStudentAction(previousState, data);
    if (result.success) {
      onClose();
      router.refresh();
    }
    return result;
  }, { message: null });

  return <ResponsiveDialog open={open} onOpenChange={(nextOpen) => {
    if (!nextOpen && pending) return;
    setOpen(nextOpen);
    if (!nextOpen) onClose();
  }}>
    <ResponsiveDialogTrigger render={<Button type="button" className="w-full sm:w-auto" />}><PlusIcon />Agregar alumno</ResponsiveDialogTrigger>
    <ResponsiveDialogContent className="font-montserrat md:max-w-md" showCloseButton={!pending}>
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle>Agregar alumno</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>Creá un alumno para esta familia con su nombre y grupo. Podrán completar su ficha más adelante.</ResponsiveDialogDescription>
      </ResponsiveDialogHeader>
      <ResponsiveDialogBody>
        {open ? <form action={formAction} aria-label="Agregar alumno" aria-busy={pending} className="space-y-4">
          <input type="hidden" name="familyId" value={familyId} />
          <fieldset disabled={pending || !groups.length} className="grid gap-4">
            <label className="grid gap-2 text-sm font-medium text-slate-700">Nombre
              <Input name="name" defaultValue="" required autoComplete="off" autoFocus />
            </label>
            <label className="grid gap-2 text-sm font-medium text-slate-700">Grupo
              <select name="groupId" defaultValue="" required className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm">
                <option value="" disabled>Seleccionar grupo</option>
                {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
          </fieldset>
          {!groups.length ? <p className="text-sm text-slate-600">No hay grupos activos. Activá un grupo antes de agregar alumnos.</p> : null}
          {state.message ? <p role="alert" className="text-sm text-red-700">{state.message}</p> : null}
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={pending || !groups.length}>{pending ? "Guardando..." : "Guardar alumno"}</Button>
          </div>
        </form> : null}
      </ResponsiveDialogBody>
    </ResponsiveDialogContent>
  </ResponsiveDialog>;
}

export function FamilyStudentCreateDialog(props: Props) {
  const [session, setSession] = useState(0);
  return <StudentCreationDialog key={session} {...props} onClose={() => setSession(value => value + 1)} />;
}
