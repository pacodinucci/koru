import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BillingRubricInputError, parseBillingRubric, parseRubricAssignment, parseRubricId, validateRubricInstallments } from "@/modules/families/lib/billing-rubrics";
import { splitInstallmentAmounts } from "@/modules/families/lib/eventual-installments";
import { calculatePlanDiscount } from "@/modules/families/lib/plan-discounts";
import { getBillingPeriod } from "@/modules/families/lib/monthly-billing";
import { createDueEventualInstallmentChargesInTransaction, lockFamilyBilling } from "@/modules/families/server/eventual-installments.core";

type AssignmentInput = { familyId: string; studentId: string; rubricId: string; installmentCount: number; startMonth: number; discountPercent?: string };
type AssignmentIdentity = { familyId: string; studentId: string; assignmentId: string };
const assignmentMessage = "No encontramos una asignación de rubro vigente para este alumno y familia.";
const protectedMessage = "No podés modificar ni eliminar un rubro con pagos asignados o movimientos que no sean cargos generados impagos.";

export async function createBillingRubric(input: { name: string; amount: string }) {
  const data = parseBillingRubric(input);
  return prisma.billingRubric.create({ data });
}

export async function updateBillingRubric(input: { rubricId: string; name: string; amount: string; isActive?: boolean }) {
  const rubricId = parseRubricId(input.rubricId);
  const data = parseBillingRubric(input);
  if (input.isActive !== undefined && typeof input.isActive !== "boolean") {
    throw new BillingRubricInputError("El estado del rubro no es válido.");
  }
  // Catalog edits never change the name or total already frozen in an assignment.
  return prisma.billingRubric.update({ where: { id: rubricId }, data: { ...data, ...(input.isActive === undefined ? {} : { isActive: input.isActive }) } });
}

async function assignmentTransaction<T>(familyId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await prisma.$transaction(async tx => {
      await lockFamilyBilling(tx, familyId);
      return work(tx);
    }, { isolationLevel: "Serializable", timeout: 30000 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error.code === "P2034" || error.code === "P2003")) {
      throw new BillingRubricInputError("La cuenta cambió mientras guardabas. Actualizá la ficha, revisá los pendientes y volvé a intentar.");
    }
    throw error;
  }
}

async function requireStudent(tx: Prisma.TransactionClient, familyId: string, studentId: string) {
  const student = await tx.student.findUnique({ where: { id: studentId }, select: { familyId: true } });
  if (!student || student.familyId !== familyId) throw new BillingRubricInputError("El alumno no pertenece a esta familia.");
}

async function activeRubricSnapshot(tx: Prisma.TransactionClient, rubricId: string) {
  const rubric = await tx.billingRubric.findUnique({ where: { id: rubricId } });
  if (!rubric?.isActive) throw new BillingRubricInputError("Seleccioná un rubro activo.");
  return parseBillingRubric({ name: rubric.name, amount: rubric.amount.toString() });
}

function discountedSnapshot(grossAmount: string, discountPercent: string, count: number) {
  const discount = calculatePlanDiscount(grossAmount, discountPercent);
  validateRubricInstallments(discount.grossAmount, count);
  validateRubricInstallments(discount.netAmount, count);
  return { grossAmount: discount.grossAmount, discountAmount: discount.discountAmount, discountPercent, totalAmount: discount.netAmount };
}

export async function assignRubricToStudent(input: AssignmentInput, createdById: string) {
  const terms = parseRubricAssignment(input);
  const actorId = parseRubricId(createdById);
  const now = new Date();
  const currentPeriod = getBillingPeriod(now);
  return assignmentTransaction(terms.familyId, async tx => {
    await requireStudent(tx, terms.familyId, terms.studentId);
    const snapshot = await activeRubricSnapshot(tx, terms.rubricId);
    const assignment = await tx.eventualChargeSchedule.create({ data: {
      familyId: terms.familyId,
      studentId: terms.studentId,
      rubricId: terms.rubricId,
      itemName: snapshot.name,
      ...discountedSnapshot(snapshot.amount, terms.discountPercent, terms.installmentCount),
      installmentCount: terms.installmentCount,
      startPeriod: new Date(Date.UTC(currentPeriod.getUTCFullYear(), terms.startMonth - 1, 1)),
      createdById: actorId,
      isBase: false,
    } });
    await createDueEventualInstallmentChargesInTransaction(tx, now, currentPeriod, assignment.id);
    return assignment;
  });
}

function parseIdentity(input: AssignmentIdentity) {
  return { familyId: parseRubricId(input.familyId), studentId: parseRubricId(input.studentId), assignmentId: parseRubricId(input.assignmentId) };
}

async function editableAssignment(tx: Prisma.TransactionClient, identity: AssignmentIdentity, allowPayments = false, allowFrozenDeletion = false) {
  await requireStudent(tx, identity.familyId, identity.studentId);
  const schedule = await tx.eventualChargeSchedule.findUnique({ where: { id: identity.assignmentId } });
  if (!schedule || schedule.familyId !== identity.familyId || schedule.studentId !== identity.studentId || !schedule.rubricId || schedule.cancelledFrom || schedule.isBase || schedule.eventualChargeItemId) {
    throw new BillingRubricInputError(assignmentMessage);
  }
  const entries = await tx.familyAccountEntry.findMany({
    where: { eventualChargeScheduleId: schedule.id },
    include: { allocationsAsCharge: { include: { creditEntry: { include: { payment: true } } } }, allocationsAsCredit: true },
  });
  // A schedule link alone is insufficient proof that a row can be removed. Check
  // its generated terms and all allocation history, even allocations of voided payments.
  const protectedEntries = entries.filter(entry => entry.allocationsAsCharge.length > 0);
  // After a paid-only edit, the schedule total is the actual mixed total, not
  // the nominal discounted total. Unpaid rows still follow the nominal terms.
  const nominalNet = (protectedEntries.length || allowFrozenDeletion) && schedule.grossAmount !== null && schedule.discountPercent !== null
    ? calculatePlanDiscount(schedule.grossAmount.toString(), schedule.discountPercent.toString()).netAmount
    : schedule.totalAmount.toString();
  const amounts = splitInstallmentAmounts(nominalNet, schedule.installmentCount);
  const gross = schedule.grossAmount === null ? null : splitInstallmentAmounts(schedule.grossAmount.toString(), schedule.installmentCount);
  // Paid-only discount edits materialize every installment before storing a
  // mixed total. Once allocations are removed, deletion can recognize that
  // frozen snapshot by its complete slots, gross splits and accounting totals,
  // without repricing a single historical charge or relaxing ordinary edits.
  const frozenDeletion = allowFrozenDeletion && !protectedEntries.length && gross !== null
    && schedule.discountPercent !== null && schedule.discountAmount !== null
    && entries.length === schedule.installmentCount
    && new Set(entries.map(entry => entry.installmentNumber)).size === schedule.installmentCount
    && entries.some(entry => entry.installmentNumber !== null
      && !new Prisma.Decimal(entry.amount).equals(amounts[entry.installmentNumber - 1] ?? "-1"))
    && entries.reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0)).equals(schedule.totalAmount)
    && new Prisma.Decimal(schedule.grossAmount!).minus(schedule.totalAmount).equals(schedule.discountAmount);
  const unsafe = entries.some(entry => {
    const number = entry.installmentNumber;
    if ((!allowPayments && entry.allocationsAsCharge.length) || entry.allocationsAsCredit.length || entry.type !== "EVENTUAL_CHARGE"
      || entry.familyId !== schedule.familyId || entry.paymentId !== null || entry.billingPeriod !== null
      || entry.eventualChargeItemId !== null || number === null || !Number.isInteger(number) || number < 1 || number > schedule.installmentCount) return true;
    // Allocated rows are immutable historical terms, including partial and
    // voided-payment history. Their amounts need not match today's discount.
    if (allowPayments && entry.allocationsAsCharge.length) return false;
    const index = number - 1;
    if (frozenDeletion) {
      const amount = new Prisma.Decimal(entry.amount);
      return entry.grossAmount === null || entry.discountAmount === null
        || !new Prisma.Decimal(entry.grossAmount).equals(gross![index])
        || amount.isNegative() || amount.greaterThan(gross![index])
        || !new Prisma.Decimal(entry.discountAmount).equals(new Prisma.Decimal(gross![index]).minus(amount));
    }
    if (!new Prisma.Decimal(entry.amount).equals(amounts[index])) return true;
    if (gross) {
      return entry.grossAmount === null || entry.discountAmount === null
        || !new Prisma.Decimal(entry.grossAmount).equals(gross[index])
        || !new Prisma.Decimal(entry.discountAmount).equals(new Prisma.Decimal(gross[index]).minus(amounts[index]));
    }
    return entry.grossAmount !== null || entry.discountAmount !== null;
  });
  if (unsafe) throw new BillingRubricInputError(protectedMessage);
  return { schedule, protectedEntries, entryIds: entries.filter(entry => !entry.allocationsAsCharge.length).map(entry => entry.id) };
}

export async function updateStudentRubricAssignment(input: AssignmentInput & { assignmentId: string; discountPercent: string }, createdById: string) {
  const terms = parseRubricAssignment(input);
  const identity = parseIdentity(input);
  parseRubricId(createdById);
  const now = new Date();
  const currentPeriod = getBillingPeriod(now);
  return assignmentTransaction(identity.familyId, async tx => {
    const { schedule, entryIds, protectedEntries } = await editableAssignment(tx, identity, true);
    // A voided payment contributes no credit, but its allocation must retain the
    // same charge ID. Changing the count can reprice those unpaid charges in
    // place as long as every historically linked installment still exists.
    const previousInstallmentCount = schedule.installmentCount;
    const repriceVoidedCharges = protectedEntries.length > 0
      && terms.installmentCount !== schedule.installmentCount
      && protectedEntries.every(entry => entry.installmentNumber! <= terms.installmentCount)
      && schedule.rubricId === terms.rubricId
      && schedule.startPeriod.getUTCMonth() + 1 === terms.startMonth
      && protectedEntries.every(entry => entry.allocationsAsCharge.every(allocation =>
        allocation.creditEntry?.type === "PAYMENT" && allocation.creditEntry.payment?.status === "VOIDED"));
    if (protectedEntries.length && !repriceVoidedCharges && (schedule.rubricId !== terms.rubricId
      || schedule.installmentCount !== terms.installmentCount || schedule.startPeriod.getUTCMonth() + 1 !== terms.startMonth)) {
      throw new BillingRubricInputError("Con pagos imputados solo podés cambiar el descuento. Se conservan el rubro, las cuotas y el mes de inicio.");
    }
    // Reusing a rubric keeps its original gross/name, even if the catalog is now inactive.
    const snapshot = schedule.rubricId === terms.rubricId
      ? { name: schedule.itemName, amount: (schedule.grossAmount ?? schedule.totalAmount).toString() }
      : await activeRubricSnapshot(tx, terms.rubricId);
    const discount = discountedSnapshot(snapshot.amount, terms.discountPercent, terms.installmentCount);
    await tx.familyAccountEntry.deleteMany({ where: { id: { in: entryIds } } });
    const assignment = await tx.eventualChargeSchedule.update({ where: { id: schedule.id }, data: {
      rubricId: terms.rubricId,
      itemName: snapshot.name,
      ...discount,
      installmentCount: terms.installmentCount,
      startPeriod: new Date(Date.UTC(schedule.startPeriod.getUTCFullYear(), terms.startMonth - 1, 1)),
    } });
    if (repriceVoidedCharges) {
      const amounts = splitInstallmentAmounts(discount.totalAmount, terms.installmentCount);
      const gross = splitInstallmentAmounts(discount.grossAmount, terms.installmentCount);
      for (const entry of protectedEntries) {
        const index = entry.installmentNumber! - 1;
        await tx.familyAccountEntry.update({ where: { id: entry.id }, data: {
          amount: amounts[index], grossAmount: gross[index],
          discountAmount: new Prisma.Decimal(gross[index]).minus(amounts[index]),
          description: entry.description.replace(
            ` · cuota ${entry.installmentNumber}/${previousInstallmentCount} · `,
            ` · cuota ${entry.installmentNumber}/${terms.installmentCount} · `,
          ),
        } });
      }
      await createDueEventualInstallmentChargesInTransaction(tx, now, currentPeriod, assignment.id);
      return assignment;
    }
    if (protectedEntries.length) {
      // Freeze every unpaid installment, including future ones, using the new
      // nominal terms before storing the actual mixed total. Existing rows stop
      // generators/previews from redistributing that mixed total in the future.
      const horizon = new Date(Date.UTC(schedule.startPeriod.getUTCFullYear(), terms.startMonth - 1 + terms.installmentCount, 1));
      await createDueEventualInstallmentChargesInTransaction(tx, horizon, horizon, assignment.id);
      const nominalAmounts = splitInstallmentAmounts(discount.totalAmount, terms.installmentCount);
      let total = new Prisma.Decimal(discount.totalAmount);
      for (const entry of protectedEntries) {
        total = total.plus(entry.amount).minus(nominalAmounts[entry.installmentNumber! - 1]);
      }
      return tx.eventualChargeSchedule.update({ where: { id: schedule.id }, data: {
        totalAmount: total, discountAmount: new Prisma.Decimal(discount.grossAmount).minus(total),
      } });
    }
    await createDueEventualInstallmentChargesInTransaction(tx, now, currentPeriod, assignment.id);
    return assignment;
  });
}

/** Remove only a PAYMENT allocation; condonaciones are intentionally unsupported. */
export async function removeStudentRubricAllocation(input: AssignmentIdentity & { allocationId: string }, createdById: string) {
  const identity = parseIdentity(input);
  const allocationId = parseRubricId(input.allocationId);
  parseRubricId(createdById);
  return assignmentTransaction(identity.familyId, async tx => {
    await requireStudent(tx, identity.familyId, identity.studentId);
    const schedule = await tx.eventualChargeSchedule.findUnique({ where: { id: identity.assignmentId } });
    if (!schedule || schedule.familyId !== identity.familyId || schedule.studentId !== identity.studentId
      || !schedule.rubricId || schedule.cancelledFrom || schedule.isBase || schedule.eventualChargeItemId) {
      throw new BillingRubricInputError(assignmentMessage);
    }
    const allocation = await tx.familyPaymentAllocation.findUnique({ where: { id: allocationId }, include: {
      chargeEntry: true, creditEntry: { include: { payment: true } },
    } });
    const charge = allocation?.chargeEntry;
    const credit = allocation?.creditEntry;
    const payment = credit?.payment;
    if (!allocation || !charge || charge.familyId !== identity.familyId
      || charge.eventualChargeScheduleId !== schedule.id || charge.type !== "EVENTUAL_CHARGE"
      || charge.paymentId !== null || charge.billingPeriod !== null || charge.eventualChargeItemId !== null
      || charge.installmentNumber === null || !Number.isInteger(charge.installmentNumber)
      || charge.installmentNumber < 1 || charge.installmentNumber > schedule.installmentCount
      || !credit || credit.familyId !== identity.familyId || credit.type !== "PAYMENT"
      || !payment || payment.familyId !== identity.familyId || credit.paymentId !== payment.id
      || (payment.status !== "REGISTERED" && payment.status !== "VOIDED")) {
      throw new BillingRubricInputError("No encontramos una imputación de pago válida para este rubro. Las condonaciones no se pueden quitar desde aquí.");
    }
    // Voided history can be detached too, but never reactivates its credit.
    return tx.familyPaymentAllocation.delete({ where: { id: allocation.id } });
  });
}

export async function deleteStudentRubricAssignment(input: AssignmentIdentity, createdById: string) {
  const identity = parseIdentity(input);
  parseRubricId(createdById);
  return assignmentTransaction(identity.familyId, async tx => {
    const { schedule, entryIds } = await editableAssignment(tx, identity, false, true);
    await tx.familyAccountEntry.deleteMany({ where: { id: { in: entryIds } } });
    return tx.eventualChargeSchedule.delete({ where: { id: schedule.id } });
  });
}
