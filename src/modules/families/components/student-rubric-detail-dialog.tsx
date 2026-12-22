"use client";

import { useActionState, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ResponsiveDialog, ResponsiveDialogBody, ResponsiveDialogContent, ResponsiveDialogDescription, ResponsiveDialogHeader, ResponsiveDialogTitle, ResponsiveDialogTrigger } from "@/components/ui/responsive-dialog";
import { currency, type StudentRubricAssignment } from "@/modules/families/components/student-rubric-assignment-form";
import { deleteStudentRubricAssignmentAction, removeStudentRubricAllocationAction } from "@/modules/families/server/rubrics.actions";

export type RubricAllocation = {
  id: string; amount: string; installmentNumber: number | null; creditType: string;
  payment: { id: string; amount: string; method: string; reference: string | null; status: string; paidAt: string; voidReason?: string | null } | null;
};
type DetailAssignment = Omit<StudentRubricAssignment, "rubricId"> & {
  rubricId: string | null; totalAmount: string; discountAmount: string; cancelledFrom: string | null; isBase: boolean; isLegacy?: boolean;
};
type Props = {
  familyId: string; studentId: string; assignment: DetailAssignment; allocations: RubricAllocation[];
  canManageFamily: boolean; canManagePayments: boolean; children?: ReactNode;
};
const initialState: { message: string | null; success?: boolean } = { message: null };
const month = (date: string) => new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(date));
const methods: Record<string, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", BANK_TRANSFER: "Transferencia", CARD: "Tarjeta", OTHER: "Otro" };

function DetailDialog({ familyId, studentId, assignment, allocations, canManageFamily, canManagePayments, children, onClose }: Props & { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const router = useRouter();
  const [state, action, pending] = useActionState(async (previous: typeof initialState, data: FormData) => {
    const result = data.has("allocationId")
      ? await removeStudentRubricAllocationAction(previous, data)
      : await deleteStudentRubricAssignmentAction(previous, data);
    if (result.success) {
      setConfirmation(null);
      router.refresh();
    }
    return result;
  }, initialState);
  const mutable = Boolean(assignment.rubricId) && !assignment.isBase && !assignment.isLegacy && !assignment.cancelledFrom;
  const canDelete = canManageFamily && mutable && allocations.length === 0;
  const selected = allocations.find(allocation => allocation.id === confirmation);
  const identifiers = <>
    <input type="hidden" name="familyId" value={familyId} />
    <input type="hidden" name="studentId" value={studentId} />
    <input type="hidden" name="assignmentId" value={assignment.id} />
  </>;

  return <ResponsiveDialog open={open} onOpenChange={(next) => {
    if (pending) return;
    setOpen(next);
    if (!next) onClose();
  }}>
    <ResponsiveDialogTrigger render={<button type="button" aria-label={`Ver detalle de ${assignment.itemName}`} className="min-w-0 flex-1 rounded-md p-3 text-left text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />}>{children ?? assignment.itemName}</ResponsiveDialogTrigger>
    <ResponsiveDialogContent className="font-montserrat md:max-w-2xl" showCloseButton={!pending}>
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle style={{ fontFamily: "var(--font-montserrat)" }}>Detalle del rubro · {assignment.itemName}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>Importes asignados y pagos imputados a este rubro del alumno.</ResponsiveDialogDescription>
      </ResponsiveDialogHeader>
      <ResponsiveDialogBody className="space-y-4">
        <p>Bruto: {currency(assignment.grossAmount)} · Descuento ({assignment.discountPercent}%): {currency(assignment.discountAmount)} · Neto: {currency(assignment.totalAmount)}</p>
        <p>{assignment.installmentCount} {assignment.installmentCount === 1 ? "cuota" : "cuotas"} · Desde {month(assignment.startPeriod)} · Meses consecutivos.</p>
        {assignment.cancelledFrom ? <p>Cancelado desde {month(assignment.cancelledFrom)}</p> : null}
        <section aria-label="Pagos e imputaciones" className="space-y-3">
          <h3 className="font-medium">Pagos imputados</h3>
          {allocations.length ? <ul className="space-y-3">{allocations.map(allocation => <li key={allocation.id} className="space-y-2 rounded-md border border-slate-200 p-3">
            <p>Cuota {allocation.installmentNumber ?? "sin número"} · Imputado: {currency(allocation.amount)}</p>
            {allocation.payment ? <>
              <p>Total del pago: {currency(allocation.payment.amount)} · {new Intl.DateTimeFormat("es-AR", { timeZone: "UTC" }).format(new Date(allocation.payment.paidAt))}</p>
              <p>{methods[allocation.payment.method] ?? allocation.payment.method} · Referencia: {allocation.payment.reference || "Sin referencia"} · {allocation.payment.status === "VOIDED" ? "Anulado" : "Registrado"}{allocation.payment.voidReason ? ` · ${allocation.payment.voidReason}` : ""}</p>
              {canManagePayments && mutable && allocation.creditType === "PAYMENT" ? <Button type="button" variant="outline" disabled={pending || confirmation !== null} onClick={() => setConfirmation(allocation.id)}>Quitar imputación</Button> : null}
            </> : <p>{allocation.creditType === "BALANCE_WAIVER" ? "Bonificación" : "Otro crédito"} · Sin pago asociado. Esta imputación también impide eliminar el rubro.</p>}
          </li>)}</ul> : <p>No hay imputaciones en este rubro.</p>}
        </section>
        {selected && canManagePayments && mutable && selected.payment && selected.creditType === "PAYMENT" ? <ResponsiveDialog open onOpenChange={(next) => {
          if (!next && !pending) setConfirmation(null);
        }}>
          <ResponsiveDialogContent className="font-montserrat md:max-w-lg" showCloseButton={!pending}>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>Confirmar quitar imputación</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>Se quitará la imputación de {currency(selected.amount)} a {assignment.itemName}, cuota {selected.installmentNumber ?? "sin número"}.</ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <ResponsiveDialogBody className="space-y-4">
              <p>El pago se conserva y no se modifican sus imputaciones a otros rubros. {selected.payment.status === "VOIDED" ? "El pago está anulado: quitar la imputación no genera crédito disponible." : "El importe liberado queda como crédito disponible para reasignar."}</p>
              <form action={action} aria-label={`Quitar imputación ${selected.id}`} aria-busy={pending}>
                {identifiers}<input type="hidden" name="allocationId" value={selected.id} />
                <fieldset disabled={pending} className="flex flex-wrap gap-2">
                  <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Quitando..." : "Confirmar quitar imputación"}</Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmation(null)}>Cancelar</Button>
                </fieldset>
              </form>
              {state.message && !state.success ? <p role="alert" className="text-sm text-slate-700">{state.message}</p> : null}
            </ResponsiveDialogBody>
          </ResponsiveDialogContent>
        </ResponsiveDialog> : null}
        {canDelete ? confirmation === "delete" ? <ResponsiveDialog open onOpenChange={(next) => {
          if (!next && !pending) setConfirmation(null);
        }}>
          <ResponsiveDialogContent className="font-montserrat md:max-w-lg" showCloseButton={!pending}>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>Confirmar eliminación del rubro</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>¿Eliminar {assignment.itemName} de este alumno?</ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <ResponsiveDialogBody className="space-y-4">
              <p>Se quitarán su programación y cargos impagos. No se elimina el rubro del catálogo ni se modifican otros rubros.</p>
              <form action={action} aria-label="Eliminar rubro del alumno" aria-busy={pending}>
                {identifiers}
                <fieldset disabled={pending} className="flex flex-wrap gap-2">
                  <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Eliminando..." : "Confirmar eliminación"}</Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmation(null)}>Cancelar eliminación</Button>
                </fieldset>
              </form>
              {state.message && !state.success ? <p role="alert" className="text-sm text-slate-700">{state.message}</p> : null}
            </ResponsiveDialogBody>
          </ResponsiveDialogContent>
        </ResponsiveDialog> : <Button type="button" variant="destructive" disabled={pending} onClick={() => setConfirmation("delete")}>Eliminar rubro</Button> : null}
        {allocations.length ? <p className="text-xs text-slate-600">Para eliminar el rubro no debe quedar ninguna imputación, incluso de pagos anulados o bonificaciones.</p> : null}
        {state.message && !selected && confirmation !== "delete" ? <p role={state.success ? "status" : "alert"} className="text-sm text-slate-700">{state.message}</p> : null}
      </ResponsiveDialogBody>
    </ResponsiveDialogContent>
  </ResponsiveDialog>;
}

export function StudentRubricDetailDialog(props: Props) {
  const [session, setSession] = useState(0);
  return <DetailDialog key={session} {...props} onClose={() => setSession(value => value + 1)} />;
}
