import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const jsx = (type, props) => ({ type, props });
function nodes(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  return [node, ...nodes(node.props?.children)];
}
function text(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  if (typeof node.type === "function") return text(node.type(node.props));
  return text(node.props?.children);
}
const user = { id: "a", name: "Test User", email: "a@example.test", phone: null, image: null, role: "PARENT", accessRole: null, family: { name: "Test Family" }, createdAt: "2026-11-23T12:00:00Z" };
function harness() {
  let cursor = 0;
  const states = [];
  const requests = [];
  const mocks = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useState(initial) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = value; }]; },
      useRef(initial) { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
    },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/responsive-dialog": Object.fromEntries(["ResponsiveDialog", "ResponsiveDialogBody", "ResponsiveDialogClose", "ResponsiveDialogContent", "ResponsiveDialogDescription", "ResponsiveDialogFooter", "ResponsiveDialogHeader", "ResponsiveDialogTitle", "ResponsiveDialogTrigger"].map(name => [name, name])),
    "@/modules/users/server/user-details.actions": { getUserDetailsAction(id) { return new Promise((resolve, reject) => requests.push({ id, resolve, reject })); } },
  };
  const mod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync("src/modules/users/components/user-details-dialog.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, { module: mod, exports: mod.exports, Intl, Date, require: id => mocks[id] });
  return { requests, render() { cursor = 0; return mod.exports.UserDetailsDialog({ userId: "a", name: "Test User", email: user.email }); }, content(value) { cursor = 0; return mod.exports.UserDetailsContent({ user: value }); } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("details load only when opened and show the selected user's fields", async () => {
  const h = harness();
  assert.equal(h.requests.length, 0);
  h.render().props.onOpenChange(true);
  assert.equal(h.requests[0].id, "a");
  assert.match(text(h.render()), /Cargando datos/);
  h.requests[0].resolve(user);
  await flush();
  const output = text(h.render());
  for (const value of ["Test User", user.email, "No informado", "Familia", "23/11/2026", "Test Family"]) assert.ok(output.includes(value), value);
  assert.equal(nodes(h.render()).some(node => node.type === "input" || node.type === "form"), false);
});

test("failure offers retry and a deleted user has a distinct message", async () => {
  const h = harness();
  h.render().props.onOpenChange(true);
  h.requests[0].reject(new Error("unavailable"));
  await flush();
  assert.match(text(h.render()), /No se pudieron cargar/);
  nodes(h.render()).find(node => node.type === "Button" && text(node) === "Reintentar").props.onClick();
  h.requests[1].resolve(null);
  await flush();
  assert.match(text(h.render()), /ya no está disponible/);
});

test("closing and reopening ignores stale data and fetches afresh", async () => {
  const h = harness();
  h.render().props.onOpenChange(true);
  h.render().props.onOpenChange(false);
  h.render().props.onOpenChange(true);
  h.requests[0].resolve(user);
  await flush();
  assert.match(text(h.render()), /Cargando datos/);
  h.requests[1].resolve({ ...user, phone: "+525512345678" });
  await flush();
  assert.match(text(h.render()), /\+525512345678/);
});

test("avatar failure falls back to initials and missing family does not invent a relation", () => {
  const h = harness();
  const value = { ...user, image: "https://example.test/avatar.png", family: null, role: "ADMIN_OPERATOR" };
  const tree = h.content(value);
  nodes(tree).find(node => node.type === "img").props.onError();
  assert.match(text(h.content(value)), /TU/);
  assert.match(text(h.content(value)), /Administrador operativo/);
  assert.doesNotMatch(text(h.content(value)), /Vinculación/);
});
