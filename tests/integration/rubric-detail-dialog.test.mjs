import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { harness } from "./billing-rubrics-ui.test.mjs";

const assignment = { id: "one", rubricId: "materials", itemName: "Materiales", grossAmount: "120", discountAmount: "20", discountPercent: "16.67", totalAmount: "100", installmentCount: 2, startPeriod: "2026-03-01T00:00:00Z", cancelledFrom: null, isBase: false };
const allocation = { id: "allocation", amount: "30", installmentNumber: 1, creditType: "PAYMENT", payment: { id: "payment", amount: "80", method: "CASH", reference: "ABC", status: "REGISTERED", paidAt: "2026-03-02T12:00:00Z" } };
function detail(ui, props = {}) {
  return React.createElement(ui.load("components/student-rubric-detail-dialog").StudentRubricDetailDialog, { familyId: "family", studentId: "ana", assignment, allocations: [allocation], canManageFamily: true, canManagePayments: true, ...props });
}
function open(ui, props = {}) {
  ui.render(detail(ui, props));
  ui.find(n => n.type === "button" && n.props["aria-label"] === "Ver detalle de Materiales").props.onClick();
  ui.render();
}

test("detail shows financial snapshot, schedule and applied vs total payment to viewers", () => {
  const ui = harness();
  open(ui, { canManageFamily: false, canManagePayments: false });
  assert.match(ui.text(), /Bruto.*120,00.*Descuento.*20,00.*Neto.*100,00/);
  assert.match(ui.text(), /2 cuotas.*marzo.*2026/);
  assert.match(ui.text(), /Imputado.*30,00.*Total del pago.*80,00/);
  assert.match(ui.text(), /Efectivo.*ABC.*Registrado/);
  assert.equal(ui.button("Quitar imputación"), undefined);
  assert.equal(ui.button("Eliminar rubro"), undefined);
  assert.equal(ui.calls.length, 0);
});

test("unlink confirms preserving payment, scopes identifiers, locks pending dismissal and refreshes", async () => {
  const ui = harness({ success: true, defer: true });
  open(ui);
  ui.button("Quitar imputación").props.onClick(); ui.render();
  assert.match(ui.text(), /pago se conserva.*crédito disponible/i);
  assert.equal(ui.calls.length, 0);
  const submission = ui.submit("Quitar imputación allocation"); ui.render();
  assert.equal(ui.button("Quitando...").props.disabled, true);
  assert.equal(ui.button("Cerrar"), undefined);
  ui.find(n => n.props.role === "dialog").props.mockChange(false); ui.render();
  assert.ok(ui.find(n => n.props.role === "dialog"));
  assert.deepEqual(ui.calls[0].fields, { familyId: "family", studentId: "ana", assignmentId: "one", allocationId: "allocation" });
  ui.release(); await submission;
  assert.equal(ui.calls[0].name, "unlink");
  assert.equal(ui.calls[1].name, "refresh");
  assert.ok(ui.find(n => n.props.role === "status"));
  ui.render(detail(ui, { allocations: [] }));
  assert.ok(ui.find(n => n.props.role === "dialog"), "server refresh preserves open dialog");
  assert.equal(ui.text().includes("ABC"), false, "refreshed props remove stale payment row");
  assert.ok(ui.button("Eliminar rubro"), "last allocation removal enables deletion");
});

test("voided and waiver history block rubric deletion; unsafe assignments expose no mutations", () => {
  for (const history of [[{ ...allocation, payment: { ...allocation.payment, status: "VOIDED", voidReason: "Duplicado" } }], [{ ...allocation, creditType: "BALANCE_WAIVER", payment: null }]]) {
    const ui = harness(); open(ui, { allocations: history });
    assert.equal(ui.button("Eliminar rubro"), undefined);
    if (history[0].payment) {
      assert.match(ui.text(), /Anulado.*Duplicado/);
      ui.button("Quitar imputación").props.onClick(); ui.render();
      assert.match(ui.text(), /no genera crédito disponible/);
    } else assert.equal(ui.button("Quitar imputación"), undefined);
  }
  for (const changes of [{ cancelledFrom: "2026-05-01" }, { isBase: true }, { isLegacy: true }, { rubricId: null }]) {
    const ui = harness(); open(ui, { assignment: { ...assignment, ...changes }, allocations: [] });
    assert.equal(ui.button("Eliminar rubro"), undefined);
    ui.render(detail(ui, { assignment: { ...assignment, ...changes } }));
    assert.equal(ui.button("Quitar imputación"), undefined);
  }
});

test("unallocated rubric deletion requires family permission and explicit confirmation", async () => {
  const ui = harness(); open(ui, { allocations: [], canManagePayments: false });
  assert.match(ui.text(), /No hay imputaciones/);
  ui.button("Eliminar rubro").props.onClick(); ui.render();
  assert.equal(ui.calls.length, 0);
  await ui.submit("Eliminar rubro del alumno");
  assert.equal(ui.calls[0].name, "deleteAssignment");
  assert.deepEqual(ui.calls[0].fields, { familyId: "family", studentId: "ana", assignmentId: "one" });
});

test("unlink failure preserves history, reports error, and does not refresh", async () => {
  const ui = harness({ response: "La cuenta cambió", success: false }); open(ui);
  ui.button("Quitar imputación").props.onClick(); ui.render();
  await ui.submit("Quitar imputación allocation");
  assert.match(ui.text(ui.find(n => n.props.role === "alert")), /La cuenta cambió/);
  assert.match(ui.text(), /ABC/);
  assert.equal(ui.calls.length, 1);
});
