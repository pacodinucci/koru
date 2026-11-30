import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function harness({ denied, users = [{ id: "a", email: "a@example.com", name: "A" }, { id: "b", email: "b@example.com", name: "B" }], statuses = ["sent", "sent"] } = {}) {
  const calls = [];
  const source = readFileSync(new URL("../../src/modules/users/server/user-email.actions.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, { module: mod, exports: mod.exports, URL, require(id) {
    if (id === "@/modules/auth/server/auth-guards") return { requirePermission: async (permission) => { calls.push(["permission", permission]); if (permission === denied) throw Error("forbidden"); return { id: "admin" }; } };
    if (id === "@/lib/prisma") return { prisma: { user: { findMany: async (query) => { calls.push(["query", JSON.parse(JSON.stringify(query))]); return users; } } } };
    if (id === "@/modules/mailing/server/mailing.service") return { sendMail: async (input) => { calls.push(["send", input]); const status = statuses.shift(); if (status === "throw") throw Error("provider unavailable"); return { status }; } };
    if (id === "@/modules/mailing/templates/manual-user-email") return { ManualUserEmail: () => null };
    if (id === "@/lib/env") return { env: { APP_URL: "https://koru.example", BETTER_AUTH_URL: "https://auth.example" } };
    if (id === "next/cache") return { revalidatePath: (path) => calls.push(["revalidate", path]) };
    return require(id);
  } });
  return { action: mod.exports.sendUserEmailAction, calls };
}
function form(ids = ["a", "b"], subject = " Aviso ", message = " Hola\nFamilias ") {
  const data = new FormData();
  ids.forEach((id) => data.append("userIds", id));
  data.set("subject", subject); data.set("message", message);
  return data;
}

test("manual user email requires both view and send permissions before DB or delivery", async () => {
  for (const denied of ["users.view", "mailing.send"]) {
    const h = harness({ denied });
    await assert.rejects(h.action(form()), /forbidden/);
    assert.equal(h.calls.some(([kind]) => kind !== "permission"), false);
  }
});

test("invalid recipients, blank/oversized content and header newlines have no side effects", async () => {
  for (const data of [form([]), form(Array(51).fill("a")), form(["a"], " "), form(["a"], "x".repeat(201)), form(["a"], "Hi\r\nBcc: bad"), form(["a"], "Subject", " "), form(["a"], "Subject", "x".repeat(10001))]) {
    const h = harness(); const result = await h.action(data);
    assert.equal(result.status, "error");
    assert.equal(h.calls.some(([kind]) => kind === "query" || kind === "send"), false);
  }
});

test("deleted recipients reject the entire submission without sending", async () => {
  const h = harness({ users: [{ id: "a", email: "a@example.com", name: "A" }] });
  assert.equal((await h.action(form())).status, "error");
  assert.equal(h.calls.some(([kind]) => kind === "send"), false);
});

test("canonical recipients receive individual messages without exposing other addresses", async () => {
  const h = harness(); const result = await h.action(form(["a", "b", "a"]));
  assert.equal(result.status, "success");
  assert.deepEqual(Array.from(result.sentIds), ["a", "b"]);
  const sends = h.calls.filter(([kind]) => kind === "send").map(([, input]) => input);
  assert.equal(sends.length, 2);
  assert.deepEqual(Array.from(sends[0].to, (item) => item.email), ["a@example.com"]);
  assert.deepEqual(Array.from(sends[1].to, (item) => item.email), ["b@example.com"]);
  assert.equal(sends[0].subject, "Aviso");
  assert.equal(sends[0].react.props.message, "Hola\nFamilias");
  assert.equal(sends[0].type, "MANUAL");
  assert.equal(h.calls.some(([kind, path]) => kind === "revalidate" && path === "/dashboard/mailing"), true);
});

test("partial failures identify accepted recipients so retries cannot resend to them", async () => {
  for (const failure of ["failed", "throw"]) {
    const h = harness({ statuses: ["sent", failure] });
    const result = await h.action(form());
    assert.equal(result.status, "partial");
    assert.deepEqual(Array.from(result.sentIds), ["a"]);
    assert.deepEqual(Array.from(result.failedIds), ["b"]);
  }
});

test("composer is permission gated alongside search with selection and explicit confirmation", () => {
  const view = readFileSync(new URL("../../src/modules/users/views/dashboard-users-view.tsx", import.meta.url), "utf8");
  const table = readFileSync(new URL("../../src/modules/dashboard/components/dashboard-searchable-table.tsx", import.meta.url), "utf8");
  const composer = readFileSync(new URL("../../src/modules/users/components/user-email-dialog.tsx", import.meta.url), "utf8");
  assert.match(view, /actorPermissionSet\.has\("mailing.send"\)/);
  assert.match(view, /toolbar=\{/);
  assert.match(table, /toolbar\?: ReactNode/);
  assert.match(composer, /type="checkbox"/);
  assert.match(composer, /Confirmar envío/);
  assert.match(composer, /result\.sentIds/);
  assert.match(composer, /role=\{result.status === "success" \? "status" : "alert"\}/);
  assert.match(composer, /Enviar email/);
});

test("optional CTA resolves safe Koru destinations and keeps text-only emails unchanged", async () => {
  for (const [target, path] of [["profile", "/mis-datos"], ["home", "/"]]) {
    const h = harness(); const data = form(); data.set("buttonTarget", target); data.set("buttonLabel", " Actualizar mis datos ");
    assert.equal((await h.action(data)).status, "success");
    for (const [, mail] of h.calls.filter(([kind]) => kind === "send")) {
      assert.equal(mail.react.props.button.href, "https://koru.example" + path);
      assert.equal(mail.react.props.button.label, "Actualizar mis datos");
      assert.equal(mail.react.props.button.href.includes("userId"), false);
    }
  }
  const h = harness(); await h.action(form());
  assert.equal(h.calls.find(([kind]) => kind === "send")[1].react.props.button, undefined);
});
test("invalid CTA targets and labels never query users or send", async () => {
  for (const [target, label] of [["https://evil.example", "Click"], ["//evil.example", "Click"], ["profile", " "], ["profile", "x".repeat(81)]]) {
    const h = harness(); const data = form(); data.set("buttonTarget", target); data.set("buttonLabel", label);
    assert.equal((await h.action(data)).status, "error");
    assert.equal(h.calls.some(([kind]) => kind === "query" || kind === "send"), false);
  }
});
