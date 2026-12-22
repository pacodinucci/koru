import type { PrismaClient } from '@prisma/client';
import { buildFamilyFinancialSummary } from '../../families/lib/family-financial-summary.ts';
import { centsToMoney, chargeImputationDate, signedMoneyToCents } from '../../families/lib/payment-allocation.ts';
import { hasReadPermission, validateReadArguments, type ReadHandler, type ReadResult, type ReadToolName } from './contracts.ts';

// The existing families.view administrative repository has no additional row filter.
// Authentication and the unchanged agent-admin gate remain gateway responsibilities.
type FamilyReadClient = Pick<PrismaClient, 'family' | 'familyAccountEntry' | 'familyPayment'>;
const familySelect = { id: true, name: true, status: true, kind: true } as const;
const unavailable: ReadResult = { status: 'unavailable', data: null };
const notFound: ReadResult = { status: 'not_found', data: null };
// Complete input is required by the allocation/accrual policy. Fetch one sentinel
// above each limit and fail closed, never calculate a partial balance.
const LEDGER_MAX = 1000;
const SCHEDULE_MAX = 100;
const PEOPLE_MAX = 100;
const allocationSelect = { chargeEntryId: true, amount: true } as const;
const entrySelect = {
  id: true, type: true, amount: true, description: true, occurredAt: true,
  eventualChargeScheduleId: true, installmentNumber: true,
  eventualChargeSchedule: { select: { startPeriod: true } },
  payment: { select: { status: true } },
  allocationsAsCredit: { take: LEDGER_MAX + 1, select: allocationSelect },
} as const;
const scheduleSelect = {
  id: true, familyId: true, itemName: true, isBase: true, totalAmount: true,
  grossAmount: true, installmentCount: true, startPeriod: true, effectiveFrom: true, cancelledFrom: true,
  student: { select: { firstName: true, lastName: true, familyId: true } },
  accountEntries: { take: LEDGER_MAX + 1, select: { installmentNumber: true } },
} as const;
const money = (amount: { toString(): string }) => centsToMoney(signedMoneyToCents(amount.toString()));
function pagination(args: Record<string, unknown>, total: number) {
  const page = args.page as number;
  const page_size = args.page_size as number;
  return { page, page_size, total, has_more: page * page_size < total };
}
function pageOptions(args: Record<string, unknown>) {
  return { skip: ((args.page as number) - 1) * (args.page_size as number), take: args.page_size as number };
}
function pageResult(data: unknown[], args: Record<string, unknown>, total: number): ReadResult {
  return { status: data.length ? 'ok' : 'no_matches', data, pagination: pagination(args, total) };
}

export function createFamilyHandlers(prisma: FamilyReadClient): Record<string, ReadHandler> {
  // Defense in depth for direct handler invocation, including tests and future callers.
  const guarded = (name: ReadToolName, run: (args: Record<string, unknown>) => Promise<ReadResult>): ReadHandler =>
    async (input, actor) => {
      hasReadPermission(actor, 'families.view');
      return run(validateReadArguments(name, input));
    };
  const visibleFamily = (familyId: string) => prisma.family.findFirst({ where: { id: familyId }, select: { id: true } });
  return {
    search_families: guarded('search_families', async args => {
      const where = { name: { contains: args.query as string, mode: 'insensitive' as const } };
      const [rows, total] = await Promise.all([
        prisma.family.findMany({ where, select: familySelect, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...pageOptions(args) }),
        prisma.family.count({ where }),
      ]);
      return pageResult(rows.map(row => ({ id: row.id, name: row.name, status: row.status, kind: row.kind })), args, total);
    }),
    get_family_overview: guarded('get_family_overview', async args => {
      const family = await prisma.family.findFirst({ where: { id: args.family_id as string }, select: {
        ...familySelect,
        students: { take: PEOPLE_MAX + 1, orderBy: { id: 'asc' }, select: { id: true, firstName: true, lastName: true, status: true } },
        users: { take: PEOPLE_MAX + 1, orderBy: { id: 'asc' }, select: { id: true, name: true, email: true } },
      } });
      if (!family) return notFound;
      if (family.students.length > PEOPLE_MAX || family.users.length > PEOPLE_MAX) return unavailable;
      return { status: 'ok', data: {
        id: family.id, name: family.name, status: family.status, kind: family.kind,
        students: family.students.map(student => ({ id: student.id, first_name: student.firstName, last_name: student.lastName, status: student.status })),
        guardians: family.users.map(user => ({ id: user.id, name: user.name, email: user.email })),
      } };
    }),
    get_family_account_summary: guarded('get_family_account_summary', async args => {
      const family = await prisma.family.findFirst({ where: { id: args.family_id as string }, select: {
        id: true,
        accountEntries: { take: LEDGER_MAX + 1, select: entrySelect },
        eventualChargeSchedules: { take: SCHEDULE_MAX + 1, select: scheduleSelect },
      } });
      if (!family) return notFound;
      const entries = family.accountEntries;
      const schedules = family.eventualChargeSchedules;
      if (entries.length > LEDGER_MAX || schedules.length > SCHEDULE_MAX ||
        entries.some(entry => entry.allocationsAsCredit.length > LEDGER_MAX) ||
        schedules.some(schedule => schedule.accountEntries.length > LEDGER_MAX) ||
        schedules.reduce((sum, schedule) => sum + schedule.installmentCount, 0) > LEDGER_MAX) return unavailable;
      const summary = buildFamilyFinancialSummary(entries, schedules, new Date());
      // Currency does not exist on the source ledger; do not guess ARS/MXN.
      // Counts are backend-calculated from the complete bounded ledger, not a page.
      return { status: 'ok', data: {
        family_id: family.id, balance: summary.balance, currency: null,
        pending_charge_count: summary.pendingCharges.length,
        unallocated_credit_count: summary.unallocatedCredits.length,
        projected_charge_count: summary.projectedCharges.length,
      } };
    }),
    list_family_account_entries: guarded('list_family_account_entries', async args => {
      const familyId = args.family_id as string;
      if (!await visibleFamily(familyId)) return notFound;
      const where = { familyId };
      const [entries, total] = await Promise.all([
        prisma.familyAccountEntry.findMany({ where, select: {
          id: true, type: true, amount: true, description: true, occurredAt: true,
          installmentNumber: true, eventualChargeSchedule: { select: { startPeriod: true } },
        }, orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }], ...pageOptions(args) }),
        prisma.familyAccountEntry.count({ where }),
      ]);
      return pageResult(entries.map(entry => ({ id: entry.id, type: entry.type, amount: money(entry.amount), currency: null,
        description: entry.description, occurred_at: chargeImputationDate(entry).toISOString() })), args, total);
    }),
    list_family_payments: guarded('list_family_payments', async args => {
      const familyId = args.family_id as string;
      if (!await visibleFamily(familyId)) return notFound;
      const where = { familyId };
      const [payments, total] = await Promise.all([
        prisma.familyPayment.findMany({ where, select: {
          id: true, amount: true, method: true, status: true, paidAt: true,
        }, orderBy: [{ paidAt: 'desc' }, { id: 'asc' }], ...pageOptions(args) }),
        prisma.familyPayment.count({ where }),
      ]);
      return pageResult(payments.map(payment => ({ id: payment.id, amount: money(payment.amount), currency: null,
        method: payment.method, status: payment.status, paid_at: payment.paidAt.toISOString() })), args, total);
    }),
  };
}
