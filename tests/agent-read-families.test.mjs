import assert from 'node:assert/strict';
import test from 'node:test';
import { createFamilyHandlers } from '../src/modules/agent/read-tools/families.ts';
import { buildFamilyFinancialSummary } from '../src/modules/families/lib/family-financial-summary.ts';

const actor = { id: 'admin', name: 'Admin', role: 'ADMIN', familyId: null, permissionKeys: ['families.view'] };
const names = ['search_families', 'get_family_overview', 'get_family_account_summary', 'list_family_account_entries', 'list_family_payments'];
const args = name => name === 'search_families' ? { query: 'Familia' } : { family_id: 'f' };
const entry = (id, amount, extra = {}) => ({ id, familyId: 'f', type: 'MONTHLY_CHARGE', amount, description: id,
  occurredAt: new Date('2020-01-01T15:00:00Z'), eventualChargeScheduleId: null, installmentNumber: null,
  eventualChargeSchedule: null, payment: null, allocationsAsCredit: [], ...extra });
function fixture() {
  const state = { mutations: 0, receiptCounter: 17, families: [{ id: 'f', name: 'Familia', status: 'ACTIVE', kind: 'FAMILY',
    students: [{ id: 's', firstName: 'Ana', lastName: 'A', status: 'ACTIVE', medical: 'secret' }],
    users: [{ id: 'u', name: 'Tutor', email: 't@example.test', passwordHash: 'secret', role: 'PARENT' }] }],
    entries: [entry('a', '100'), entry('b', '-25', { type: 'PAYMENT', payment: { status: 'REGISTERED' }, allocationsAsCredit: [{ chargeEntryId: 'a', amount: '25' }] })],
    schedules: [], payments: [{ id: 'p', familyId: 'f', amount: '25', method: 'CASH', status: 'REGISTERED', paidAt: new Date('2020-01-01T15:00:00Z'), attachmentUrl: 'secret' }] };
  const calls = [];
  const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => {
    if (key === 'name') return row.name.toLowerCase().includes(value.contains.toLowerCase());
    return row[key] === value;
  });
  function project(row, select) {
    assert.ok(select, 'every read must project');
    return Object.fromEntries(Object.entries(select).map(([key, spec]) => {
      assert.ok(!['passwordHash', 'role', 'medical', 'receipt', 'deliveries', 'attachmentUrl'].includes(key), `unsafe selection ${key}`);
      if (spec === true) return [key, structuredClone(row[key])];
      const value = row[key];
      if (Array.isArray(value)) return [key, value.slice(0, spec.take).map(item => project(item, spec.select))];
      return [key, value == null ? null : project(value, spec.select)];
    }));
  }
  function delegate(rows) {
    return new Proxy({}, { get(_, method) {
      if (!['findFirst', 'findMany', 'count'].includes(method)) return async () => { state.mutations++; throw Error(`forbidden ${String(method)}`); };
      return async options => {
        calls.push({ method, options });
        const found = rows().filter(row => matches(row, options.where));
        if (method === 'count') return found.length;
        if (method === 'findFirst') return found[0] ? project(found[0], options.select) : null;
        assert.ok(options.take > 0 && options.take <= 1001);
        const sorted = [...found].sort((a, b) => {
          for (const order of options.orderBy ?? []) {
            const [key, direction] = Object.entries(order)[0];
            const comparison = a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0;
            if (comparison) return direction === 'desc' ? -comparison : comparison;
          }
          return 0;
        });
        return sorted.slice(options.skip ?? 0, (options.skip ?? 0) + options.take).map(row => project(row, options.select));
      };
    } });
  }
  const prisma = { family: delegate(() => state.families.map(f => ({ ...f,
    accountEntries: state.entries.filter(e => e.familyId === f.id), eventualChargeSchedules: state.schedules }))),
    familyAccountEntry: delegate(() => state.entries), familyPayment: delegate(() => state.payments) };
  return { state, calls, handlers: createFamilyHandlers(prisma) };
}
async function unchanged(f, run) {
  const before = structuredClone(f.state);
  try { return await run(); } finally { assert.deepEqual(f.state, before); }
}
for (const name of names) {
  test(`${name}: permission and closed arguments before business reads; no mutations`, async () => {
    const f = fixture();
    await unchanged(f, async () => {
      for (const permissionKeys of [[], ['families.payments']]) {
        await assert.rejects(f.handlers[name](args(name), { ...actor, permissionKeys }), { status: 403, message: 'Acceso denegado' });
      }
      await assert.rejects(f.handlers[name]({ ...args(name), actor: 'spoof' }, actor), { status: 400, message: 'Solicitud inválida' });
      assert.equal(f.calls.length, 0);
    });
  });
  test(`${name}: successful safe result leaves stored data/counters unchanged`, async () => {
    const f = fixture();
    const result = await unchanged(f, () => f.handlers[name](args(name), actor));
    assert.equal(result.status, 'ok');
    assert.equal('source' in result, false);
    assert.doesNotMatch(JSON.stringify(result), /secret|passwordHash|attachmentUrl|medical/);
  });
}
test('search and overview return only minimal identifiers, students and guardian contact', async () => {
  const f = fixture();
  assert.deepEqual((await f.handlers.search_families({ query: ' Familia ' }, actor)).data, [{ id: 'f', name: 'Familia', status: 'ACTIVE', kind: 'FAMILY' }]);
  assert.deepEqual((await f.handlers.get_family_overview({ family_id: 'f' }, actor)).data, {
    id: 'f', name: 'Familia', status: 'ACTIVE', kind: 'FAMILY',
    students: [{ id: 's', first_name: 'Ana', last_name: 'A', status: 'ACTIVE' }],
    guardians: [{ id: 'u', name: 'Tutor', email: 't@example.test' }],
  });
});
test('absent and inaccessible family return identical not_found; empty scope no_matches', async () => {
  for (const name of names) {
    const f = fixture();
    f.state.families = [];
    const result = await unchanged(f, () => f.handlers[name](args(name), actor));
    assert.deepEqual(result, name === 'search_families'
      ? { status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false } }
      : { status: 'not_found', data: null });
    if (name !== 'search_families') assert.equal(f.calls.length, 1, 'no ledger reads without visible family');
  }
});
for (const name of ['search_families', 'list_family_account_entries', 'list_family_payments']) {
  test(`${name}: defaults, cap, deterministic pages and filtered count`, async () => {
    const f = fixture();
    const rows = name === 'search_families' ? 'families' : name === 'list_family_payments' ? 'payments' : 'entries';
    const base = f.state[rows][0];
    f.state[rows] = Array.from({ length: 12 }, (_, i) => ({ ...base, id: `r${String(i).padStart(2, '0')}` }));
    if (rows !== 'families') f.state[rows].push({ ...base, id: 'foreign', familyId: 'other' });
    await unchanged(f, async () => {
      const first = await f.handlers[name](args(name), actor);
      assert.deepEqual(first.pagination, { page: 1, page_size: 10, total: 12, has_more: true });
      const second = await f.handlers[name]({ ...args(name), page: 2 }, actor);
      assert.equal(second.data.length, 2);
      assert.equal(second.pagination.has_more, false);
      assert.equal(new Set([...first.data, ...second.data].map(x => x.id)).size, 12);
      assert.equal((await f.handlers[name]({ ...args(name), page: 1000, page_size: 1 }, actor)).status, 'no_matches');
      for (const bad of [{ page: 0 }, { page: 1001 }, { page_size: 11 }, { page_size: null }]) {
        await assert.rejects(f.handlers[name]({ ...args(name), ...bad }, actor), { status: 400 });
      }
    });
  });
}
test('summary matches existing allocation/accrual policy including historical date normalization', async () => {
  const f = fixture();
  const schedule = { id: 'sch', familyId: 'f', itemName: 'Plan', isBase: true, totalAmount: '100', grossAmount: null,
    installmentCount: 2, startPeriod: new Date('2020-01-01T00:00:00Z'), effectiveFrom: null, cancelledFrom: null, student: null,
    accountEntries: [{ installmentNumber: 1 }] };
  f.state.schedules = [schedule];
  f.state.entries[0] = entry('a', '50', { eventualChargeScheduleId: 'sch', installmentNumber: 1,
    eventualChargeSchedule: { startPeriod: schedule.startPeriod }, occurredAt: new Date('2020-09-01T00:00:00Z') });
  const expected = buildFamilyFinancialSummary(f.state.entries, f.state.schedules);
  const result = await unchanged(f, () => f.handlers.get_family_account_summary({ family_id: 'f' }, actor));
  assert.deepEqual(result.data, { family_id: 'f', balance: expected.balance, currency: null,
    pending_charge_count: expected.pendingCharges.length, unallocated_credit_count: expected.unallocatedCredits.length,
    projected_charge_count: expected.projectedCharges.length });
  assert.equal(result.data.balance, '75.00');
  const page = await unchanged(f, () => f.handlers.list_family_account_entries({ family_id: 'f' }, actor));
  assert.equal(page.data.find(e => e.id === 'a').occurred_at, expected.entries[0].occurredAt.toISOString());
  assert.equal(page.data.find(e => e.id === 'a').amount, '50.00');
  const payments = await f.handlers.list_family_payments({ family_id: 'f' }, actor);
  assert.deepEqual(payments.data[0], { id: 'p', amount: '25.00', currency: null, method: 'CASH', status: 'REGISTERED', paid_at: '2020-01-01T15:00:00.000Z' });
});
test('existing future-allocation, reversal, waiver, rounding and ownership policies remain exact', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-01T12:00:00Z') });
  const f = fixture();
  const schedule = { id: 'sch', familyId: 'f', itemName: 'Plan', isBase: true, totalAmount: '100', grossAmount: '120',
    installmentCount: 3, startPeriod: new Date('2026-10-01T00:00:00Z'), effectiveFrom: null, cancelledFrom: null,
    student: null, accountEntries: [{ installmentNumber: 2 }] };
  f.state.schedules = [schedule,
    { ...schedule, id: 'moved', student: { firstName: 'Ana', lastName: 'A', familyId: 'other' }, accountEntries: [] },
    { ...schedule, id: 'cancelled', cancelledFrom: new Date('2026-10-01T00:00:00Z'), accountEntries: [] }];
  f.state.entries = [entry('future', '33.33', { eventualChargeScheduleId: 'sch', installmentNumber: 2,
    eventualChargeSchedule: { startPeriod: schedule.startPeriod } }),
    entry('payment', '-33.33', { type: 'PAYMENT', payment: { status: 'REGISTERED' },
      allocationsAsCredit: [{ chargeEntryId: 'future', amount: '33.33' }] }),
    entry('voided', '-10', { type: 'PAYMENT', payment: { status: 'VOIDED' } }),
    entry('reversal', '10', { type: 'PAYMENT_REVERSAL' }),
    entry('waiver', '-3.34', { type: 'BALANCE_WAIVER' })];
  const result = await unchanged(f, () => f.handlers.get_family_account_summary({ family_id: 'f' }, actor));
  assert.deepEqual(result.data, { family_id: 'f', balance: '29.99', currency: null,
    pending_charge_count: 2, unallocated_credit_count: 1, projected_charge_count: 2 });
  const expected = buildFamilyFinancialSummary(f.state.entries, f.state.schedules);
  assert.equal(result.data.balance, expected.balance);
  assert.deepEqual(expected.projectedCharges.map(e => e.amount), ['33.33', '33.34']);
});
test('known empty ledger is zero, empty payment/entry pages are no_matches', async () => {
  const f = fixture();
  f.state.entries = [];
  f.state.payments = [];
  assert.equal((await unchanged(f, () => f.handlers.get_family_account_summary({ family_id: 'f' }, actor))).data.balance, '0.00');
  for (const name of ['list_family_account_entries', 'list_family_payments']) {
    assert.deepEqual(await unchanged(f, () => f.handlers[name]({ family_id: 'f' }, actor)), {
      status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false },
    });
  }
});
test('summary accepts the complete 1000-entry boundary and search counts only matches', async () => {
  const f = fixture();
  f.state.entries = Array.from({ length: 1000 }, (_, i) => entry(String(i), '0.01'));
  const result = await unchanged(f, () => f.handlers.get_family_account_summary({ family_id: 'f' }, actor));
  assert.equal(result.data.balance, '10.00');
  f.state.families.push({ ...f.state.families[0], id: 'unrelated', name: 'Other' });
  const search = await unchanged(f, () => f.handlers.search_families({ query: 'Familia', page_size: 1 }, actor));
  assert.equal(search.pagination.total, 1);
  assert.deepEqual(await unchanged(f, () => f.handlers.search_families({ query: 'No such family' }, actor)), {
    status: 'no_matches', data: [], pagination: { page: 1, page_size: 10, total: 0, has_more: false },
  });
});
test('summary refuses truncated histories, allocations, schedules and excessive projection work', async () => {
  for (const overflow of ['entries', 'allocations', 'schedules', 'installments', 'emitted']) {
    const f = fixture();
    if (overflow === 'entries') f.state.entries = Array.from({ length: 1001 }, (_, i) => entry(String(i), '1'));
    if (overflow === 'allocations') f.state.entries[1].allocationsAsCredit = Array.from({ length: 1001 }, () => ({ chargeEntryId: 'a', amount: '1' }));
    if (overflow === 'schedules') f.state.schedules = Array.from({ length: 101 }, () => ({ accountEntries: [] }));
    if (overflow === 'installments') f.state.schedules = [{ installmentCount: 1001, accountEntries: [] }];
    if (overflow === 'emitted') f.state.schedules = [{ installmentCount: 1, accountEntries: Array.from({ length: 1001 }, () => ({ installmentNumber: 1 })) }];
    assert.deepEqual(await unchanged(f, () => f.handlers.get_family_account_summary({ family_id: 'f' }, actor)), { status: 'unavailable', data: null });
  }
});
test('overview refuses truncated related people rather than presenting a complete family', async () => {
  const f = fixture();
  f.state.families[0].students = Array.from({ length: 101 }, () => f.state.families[0].students[0]);
  assert.deepEqual(await unchanged(f, () => f.handlers.get_family_overview({ family_id: 'f' }, actor)), { status: 'unavailable', data: null });
});
