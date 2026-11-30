import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import React from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
function harness(send = async () => ({ status: "success", message: "Aceptados", sentIds: ["a"], failedIds: [] }), extraUsers = []) {
  const state = []; let cursor = 0; const calls = [];
  const mocks = {
    react: { ...React, useState: (initial) => { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], (value) => { state[i] = typeof value === "function" ? value(state[i]) : value; }]; }, useRef: (initial) => { const i = cursor++; return state[i] ??= { current: initial }; } },
    "@/modules/users/server/user-email.actions": { sendUserEmailAction: async (data) => { calls.push(data); return send(data); } },
  };
  for (const [module, names] of Object.entries({
    "@/components/ui/button": ["Button"], "@/components/ui/input": ["Input"], "lucide-react": ["MailIcon"],
    "@/components/ui/responsive-dialog": ["ResponsiveDialog", "ResponsiveDialogBody", "ResponsiveDialogContent", "ResponsiveDialogDescription", "ResponsiveDialogFooter", "ResponsiveDialogHeader", "ResponsiveDialogTitle", "ResponsiveDialogTrigger"],
  })) mocks[module] = Object.fromEntries(names.map((name) => [name, function Component() {}]));
  const source = readFileSync(new URL("../../src/modules/users/components/user-email-dialog.tsx", import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, { module: mod, exports: mod.exports, FormData, require: (id) => mocks[id] ?? require(id) });
  function find(predicate, node) {
    if (!React.isValidElement(node)) return [];
    return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props.children).flatMap((child) => find(predicate, child))];
  }
  const users = [{ id: "a", name: "Ana", email: "ana@example.com", role: "PARENT" }, { id: "b", name: "Bob", email: "bob@example.com", role: "TEACHER" }, ...extraUsers];
  const render = () => { cursor = 0; return mod.exports.UserEmailDialog({ users }); };
  const button = (label, tree) => find((node) => node.type === mocks["@/components/ui/button"].Button && node.props.children === label, tree)[0];
  const input = (id, tree) => find((node) => node.props.id === id, tree)[0];
  function fill() {
    let tree = render(); tree.props.onOpenChange(true); tree = render();
    find((node) => node.type === "input" && node.props.type === "checkbox", tree)[0].props.onChange({ target: { checked: true } });
    input("user-email-subject", tree).props.onChange({ target: { value: "Aviso" } });
    input("user-email-message", tree).props.onChange({ target: { value: "Hola familias" } });
    return render();
  }
  return { render, find, calls, button, input, fill };
}

test("composer filters recipients, requires explicit confirmation and cancel never sends", () => {
  const h = harness(); let tree = h.fill();
  assert.equal(h.button("Revisar envío", tree).props.disabled, false);
  h.input("email-recipient-search", tree).props.onChange({ target: { value: " BOB " } }); tree = h.render();
  assert.equal(h.find((node) => node.type === "input" && node.props.type === "checkbox", tree).length, 1);
  h.find((node) => node.type === "form", tree)[0].props.onSubmit({ preventDefault() {} }); tree = h.render();
  assert.ok(h.button("Confirmar envío", tree));
  assert.equal(h.calls.length, 0);
  h.button("Volver a editar", tree).props.onClick(); tree = h.render();
  h.button("Cerrar", tree).props.onClick();
  assert.equal(h.render().props.open, false);
  assert.equal(h.calls.length, 0);
});

test("confirmation sends once, blocks closing while pending and clears successful recipients", async () => {
  let finish; const h = harness(() => new Promise((resolve) => { finish = resolve; }));
  let tree = h.fill(); h.find((node) => node.type === "form", tree)[0].props.onSubmit({ preventDefault() {} }); tree = h.render();
  h.button("Confirmar envío", tree).props.onClick(); h.button("Confirmar envío", tree).props.onClick(); tree = h.render();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].getAll("userIds"), ["a"]);
  assert.equal(h.calls[0].get("subject"), "Aviso");
  assert.equal(h.calls[0].get("message"), "Hola familias");
  assert.equal(h.button("Enviando…", tree).props.disabled, true);
  tree.props.onOpenChange(false); assert.equal(h.render().props.open, true);
  finish({ status: "success", message: "Aceptados", sentIds: ["a"], failedIds: [] });
  await new Promise((resolve) => setImmediate(resolve)); tree = h.render();
  assert.match(h.find((node) => node.props.role === "status", tree)[0].props.children, /1 emails aceptados por el proveedor/);
  assert.equal(h.input("user-email-subject", tree).props.value, "");
  assert.equal(h.find((node) => node.type === "input" && node.props.type === "checkbox", tree)[0].props.checked, false);
});

test("partial failure keeps only failed recipients selected and preserves the draft", async () => {
  const h = harness(async () => ({ status: "partial", message: "Un fallo", sentIds: ["a"], failedIds: ["b"] }));
  let tree = h.fill(); h.find((node) => node.type === "input" && node.props.type === "checkbox", tree)[1].props.onChange({ target: { checked: true } }); tree = h.render();
  h.find((node) => node.type === "form", tree)[0].props.onSubmit({ preventDefault() {} }); tree = h.render(); h.button("Confirmar envío", tree).props.onClick();
  await new Promise((resolve) => setImmediate(resolve)); tree = h.render();
  const checks = h.find((node) => node.type === "input" && node.props.type === "checkbox", tree);
  assert.equal(checks[0].props.checked, false); assert.equal(checks[1].props.checked, true);
  assert.equal(h.input("user-email-subject", tree).props.value, "Aviso");
  assert.match(h.find((node) => node.props.role === "alert", tree)[0].props.children, /1 aceptados por el proveedor; 1 no se pudieron enviar/);
});

test("group selection combines families and every teacher role without duplicates and ignores search", () => {
  const h = harness(undefined, [
    { id: "c", name: "Admin teacher", email: "c@example.com", role: "ADMIN_TEACHER" },
    { id: "d", name: "Psycho teacher", email: "d@example.com", role: "PSYCHOPEDAGOGY_TEACHER" },
    { id: "e", name: "Admin", email: "e@example.com", role: "ADMIN" },
  ]);
  let tree = h.render();
  h.input("email-recipient-search", tree).props.onChange({ target: { value: "Ana" } }); tree = h.render();
  h.button("Docentes", tree).props.onClick(); tree = h.render();
  h.button("Familias", tree).props.onClick(); tree = h.render();
  h.button("Docentes", tree).props.onClick(); tree = h.render();
  h.input("email-recipient-search", tree).props.onChange({ target: { value: "" } }); tree = h.render();
  const checks = () => h.find((node) => node.type === "input" && node.props.type === "checkbox", tree);
  assert.deepEqual(checks().map((node) => node.props.checked), [true, true, true, true, false]);
  h.button("Todos", tree).props.onClick(); tree = h.render();
  assert.equal(checks().every((node) => node.props.checked), true);
  checks()[0].props.onChange({ target: { checked: false } }); tree = h.render();
  assert.equal(checks()[0].props.checked, false);
  assert.equal(checks().filter((node) => node.props.checked).length, 4);
  h.button("Limpiar selección", tree).props.onClick(); tree = h.render();
  assert.equal(checks().some((node) => node.props.checked), false);
  assert.equal(h.calls.length, 0);
});

test("all recipients above 50 are delivered in bounded batches after confirmation", async () => {
  const more = Array.from({ length: 49 }, (_, i) => ({ id: "extra-" + i, name: "User " + i, email: "extra" + i + "@example.com", role: "PARENT" }));
  const h = harness(async (data) => ({ status: "success", message: "Accepted", sentIds: data.getAll("userIds"), failedIds: [] }), more);
  let tree = h.fill(); h.button("Todos", tree).props.onClick(); tree = h.render();
  h.find((node) => node.type === "form", tree)[0].props.onSubmit({ preventDefault() {} }); tree = h.render();
  h.button("Confirmar envío", tree).props.onClick();
  await new Promise((resolve) => setImmediate(resolve)); tree = h.render();
  assert.deepEqual(h.calls.map((data) => data.getAll("userIds").length), [50, 1]);
  assert.equal(new Set(h.calls.flatMap((data) => data.getAll("userIds"))).size, 51);
  assert.equal(h.find((node) => node.props.role === "status", tree).length, 1);
  assert.equal(h.find((node) => node.type === "input" && node.props.type === "checkbox" && node.props.checked, tree).length, 0);
});

test("optional CTA is reviewed and sent in every batch; disabling it sends no label", async () => {
  for (const target of ["profile", "none"]) {
    const h = harness(); let tree = h.fill();
    h.input("email-button-target", tree).props.onChange({ target: { value: "profile" } }); tree = h.render();
    h.input("email-button-label", tree).props.onChange({ target: { value: "Actualizar teléfono" } }); tree = h.render();
    if (target === "none") { h.input("email-button-target", tree).props.onChange({ target: { value: "none" } }); tree = h.render(); }
    h.find((node) => node.type === "form", tree)[0].props.onSubmit({ preventDefault() {} }); tree = h.render();
    assert.equal(h.find((node) => node.type === "span" && node.props.children === "Actualizar teléfono", tree).length, target === "profile" ? 1 : 0);
    h.button("Confirmar envío", tree).props.onClick();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.calls[0].get("buttonTarget"), target);
    assert.equal(h.calls[0].get("buttonLabel"), target === "profile" ? "Actualizar teléfono" : "");
  }
});
