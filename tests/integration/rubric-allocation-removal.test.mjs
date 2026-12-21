import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { Prisma } from "@prisma/client";
const require = createRequire(import.meta.url);
const validators = require("../../src/modules/families/lib/billing-rubrics.ts");
function load(path, mocks) {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, Date, process, require: name => name in mocks ? mocks[name] : require(name) });
  return exports;
}
const identity = { familyId: "family", studentId: "student", assignmentId: "schedule" };
const input = { ...identity, allocationId: "allocation" };
function setup(status = "REGISTERED") {
  const state = {
    student: { familyId: "family" },
    schedule: { id: "schedule", familyId: "family", studentId: "student", rubricId: "rubric", isBase: false, eventualChargeItemId: null, cancelledFrom: null, installmentCount: 3, grossAmount: "120", discountPercent: "10", totalAmount: "112", discountAmount: "8" },
    entries: [40, 36, 36].map((amount, i) => ({ id: `charge${i}`, familyId: "family", type: "EVENTUAL_CHARGE", amount: String(amount), grossAmount: "40", discountAmount: String(40 - amount), installmentNumber: i + 1, eventualChargeScheduleId: "schedule", eventualChargeItemId: null, paymentId: null, billingPeriod: null })),
    credit: { id: "credit", familyId: "family", type: "PAYMENT", amount: "-50", paymentId: "payment" },
    payment: { id: "payment", familyId: "family", status, amount: "50" },
    allocations: [{ id: "allocation", chargeEntryId: "charge0", creditEntryId: "credit", amount: "10" }, { id: "other", chargeEntryId: "unrelated", creditEntryId: "credit", amount: "20" }],
    receipt: { id: "receipt", paymentId: "payment" }, counter: 9,
  };
  let conflict;
  const events = [], paths = [], permissions = [];
  const db = {
    student: { findUnique: async () => state.student },
    eventualChargeSchedule: { findUnique: async ({ where }) => state.schedule?.id === where.id ? state.schedule : null, delete: async () => { state.schedule = null; } },
    familyAccountEntry: {
      findMany: async () => state.entries.map(e => ({ ...e, allocationsAsCredit: [], allocationsAsCharge: state.allocations.filter(a => a.chargeEntryId === e.id).map(a => ({ ...a, creditEntry: { ...state.credit, payment: state.payment } })) })),
      deleteMany: async ({ where }) => { state.entries = state.entries.filter(e => !where.id.in.includes(e.id)); },
    },
    familyPaymentAllocation: {
      findUnique: async ({ where }) => { const a = state.allocations.find(a => a.id === where.id); return a ? { ...a, chargeEntry: state.entries.find(e => e.id === a.chargeEntryId), creditEntry: { ...state.credit, payment: state.payment } } : null; },
      delete: async ({ where }) => { events.push("delete-allocation"); const a = state.allocations.find(a => a.id === where.id); state.allocations = state.allocations.filter(a => a.id !== where.id); return a; },
    },
    $queryRaw: async (strings, ...values) => { assert.match(strings.join("?"), /pg_advisory_xact_lock/); assert.deepEqual(values, ["family"]); events.push("lock"); },
    $transaction: async (work, options) => {
      assert.equal(options.isolationLevel, "Serializable"); assert.equal(options.timeout, 30000);
      const before = structuredClone(state);
      try { const result = await work(db); if (conflict) throw { code: conflict }; return result; }
      catch (e) { Object.assign(state, before); throw e; }
    },
  };
  const service = load("src/modules/families/server/rubrics.service.ts", {
    "server-only": {}, "@/lib/prisma": { prisma: db }, "@/modules/families/lib/billing-rubrics": validators,
    "@/modules/families/lib/eventual-installments": require("../../src/modules/families/lib/eventual-installments.ts"),
    "@/modules/families/lib/plan-discounts": require("../../src/modules/families/lib/plan-discounts.ts"),
    "@/modules/families/lib/monthly-billing": {},
    "@/modules/families/server/eventual-installments.core": require("../../src/modules/families/server/eventual-installments.core.ts"),
  });
  const actions = load("src/modules/families/server/rubrics.actions.ts", {
    "@/modules/auth/server/auth-guards": { requirePermission: async p => { permissions.push(p); if (state.denied) throw Error("forbidden"); return { id: "admin" }; } },
    "@/modules/families/lib/billing-rubrics": validators, "@/modules/families/server/rubrics.service": service,
    "next/cache": { revalidatePath: path => paths.push(path) },
  });
  const form = new FormData(); for (const [key, value] of Object.entries(input)) form.set(key, value);
  return { state, service, actions, form, paths, permissions, events, snapshot: () => JSON.stringify(state), conflict: code => { conflict = code; } };
}
async function rejected(f, invoke) {
  const before = f.snapshot(); await assert.rejects(invoke); assert.equal(f.snapshot(), before); assert.deepEqual(f.paths, []);
}
function summary(f) {
  const { buildAllocationSummary } = require("../../src/modules/families/lib/payment-allocation.ts");
  return buildAllocationSummary([
    ...f.state.entries.map(e => ({ ...e, occurredAt: new Date("2026-01-01"), allocationsAsCredit: [] })),
    { ...f.state.credit, occurredAt: new Date("2026-01-01"), payment: f.state.payment, allocationsAsCredit: f.state.allocations },
  ]);
}
test("remove only exact allocation for active and VOIDED payments; preserve ledger, other rubrics, receipts and counters", async () => {
  for (const status of ["REGISTERED", "VOIDED"]) {
    const f = setup(status); const before = structuredClone(f.state);
    const availableBefore = summary(f).unallocatedCredits;
    await f.service.removeStudentRubricAllocation(input, "admin");
    before.allocations.shift(); assert.equal(f.snapshot(), JSON.stringify(before));
    if (status === "REGISTERED") {
      assert.equal(availableBefore[0].unallocatedAmount, "20.00");
      assert.equal(summary(f).unallocatedCredits[0].unallocatedAmount, "30.00");
    } else assert.deepEqual(summary(f).unallocatedCredits, []);
    assert.deepEqual(f.events, ["lock", "delete-allocation"]);
    await rejected(f, () => f.service.removeStudentRubricAllocation(input, "admin"));
    await f.service.deleteStudentRubricAssignment(identity, "admin");
    assert.equal(f.state.schedule, null); assert.deepEqual(f.state.entries, []);
    assert.deepEqual(f.state.allocations, before.allocations); assert.deepEqual(f.state.payment, before.payment);
  }
});
test("membership, identity, unsupported waivers, invalid charge/credit/payment reject without any writes", async () => {
  const patches = [
    s => { s.student.familyId = "other"; }, s => { s.schedule.familyId = "other"; }, s => { s.schedule.studentId = "other"; },
    s => { s.schedule.cancelledFrom = new Date(); }, s => { s.schedule.rubricId = null; }, s => { s.schedule.isBase = true; }, s => { s.schedule.eventualChargeItemId = "legacy"; },
    s => { s.entries[0].familyId = "other"; }, s => { s.entries[0].eventualChargeScheduleId = "other"; }, s => { s.entries[0].type = "MONTHLY_CHARGE"; },
    s => { s.credit.familyId = "other"; }, s => { s.credit.type = "BALANCE_WAIVER"; }, s => { s.credit.paymentId = "other"; },
    s => { s.payment.familyId = "other"; }, s => { s.payment = null; }, s => { s.allocations[0].chargeEntryId = "missing"; },
  ];
  for (const patch of patches) { const f = setup(); patch(f.state); await rejected(f, () => f.service.removeStudentRubricAllocation(input, "admin")); }
  for (const key of Object.keys(input)) { const f = setup(); await rejected(f, () => f.service.removeStudentRubricAllocation({ ...input, [key]: " " }, "admin")); }
  const f = setup(); await rejected(f, () => f.service.removeStudentRubricAllocation(input, " "));
});
test("serializable/FK conflicts roll back exact allocation removal with bounded feedback", async () => {
  for (const code of ["P2034", "P2003"]) {
    const f = setup(); f.conflict(code); const before = f.snapshot();
    const result = await f.actions.removeStudentRubricAllocationAction({ message: null }, f.form);
    assert.equal(result.success, false); assert.equal(result.message, "La cuenta cambió mientras guardabas. Actualizá la ficha, revisá los pendientes y volvé a intentar.");
    assert.equal(f.snapshot(), before); assert.deepEqual(f.paths, []); assert.deepEqual(f.events, ["lock", "delete-allocation"]);
  }
});
test("action requires payments, returns exact success and revalidates financial paths; deletion still requires manage", async () => {
  const f = setup();
  const result = await f.actions.removeStudentRubricAllocationAction({ message: null }, f.form);
  assert.equal(result.success, true); assert.equal(result.message, "Imputación eliminada. El pago y sus otras imputaciones se conservaron.");
  assert.deepEqual(f.permissions, ["families.payments"]);
  assert.deepEqual(f.paths, ["/dashboard/families", "/dashboard/families/rubrics", "/dashboard/families/family"]);
  await f.actions.deleteStudentRubricAssignmentAction({ message: null }, f.form);
  assert.equal(f.permissions.at(-1), "families.manage");
  const denied = setup(); denied.state.denied = true;
  await rejected(denied, () => denied.actions.removeStudentRubricAllocationAction({ message: null }, denied.form));
});
test("delete action reports success true after deletion for modal refresh", async () => {
  const f = setup();
  f.state.allocations.shift();
  const result = await f.actions.deleteStudentRubricAssignmentAction({ message: null }, f.form);
  assert.equal(result.success, true);
  assert.equal(result.message, "Rubro eliminado. Se quitaron únicamente sus cargos impagos.");
  assert.equal(f.state.schedule, null);
  assert.deepEqual(f.state.entries, []);
  assert.deepEqual(f.permissions, ["families.manage"]);
  assert.deepEqual(f.paths, ["/dashboard/families", "/dashboard/families/rubrics", "/dashboard/families/family"]);
});
test("delete action reports success false on rejection without mutations or revalidation", async () => {
  const f = setup();
  const before = f.snapshot();
  const result = await f.actions.deleteStudentRubricAssignmentAction({ message: null }, f.form);
  assert.equal(result.success, false);
  assert.equal(result.message, "No podés modificar ni eliminar un rubro con pagos asignados o movimientos que no sean cargos generados impagos.");
  assert.equal(f.snapshot(), before);
  assert.deepEqual(f.permissions, ["families.manage"]);
  assert.deepEqual(f.paths, []);
});
test("frozen historical terms may offset each other even when total equals nominal discount", async () => {
  const f = setup();
  f.state.entries[1].amount = "32";
  f.state.entries[1].discountAmount = "8";
  f.state.schedule.totalAmount = "108";
  f.state.schedule.discountAmount = "12";
  await f.service.removeStudentRubricAllocation(input, "admin");
  assert.deepEqual(f.state.entries.map(e => e.amount), ["40", "32", "36"]);
  await f.service.deleteStudentRubricAssignment(identity, "admin");
  assert.equal(f.state.schedule, null); assert.deepEqual(f.state.entries, []);
});
test("PRESERVE deletion rejects every allocation, and mixed-total exceptions reject corrupt or incomplete charges", async () => {
  const allocated = setup(); await rejected(allocated, () => allocated.service.deleteStudentRubricAssignment(identity, "admin"));
  for (const patch of [s => { s.entries[0].amount = "39"; }, s => { s.entries.pop(); }, s => { s.entries[0].discountAmount = "1"; }, s => { s.entries[0].grossAmount = "41"; }, s => { s.entries[0].installmentNumber = 2; }, s => { s.entries[0].amount = "-1"; }]) {
    const f = setup(); f.state.allocations.shift(); patch(f.state); await rejected(f, () => f.service.deleteStudentRubricAssignment(identity, "admin"));
  }
});
