import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
 const source = readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
 const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
 const mod = { exports: {} };
 vm.runInNewContext(output, { module: mod, exports: mod.exports, URL, URLSearchParams, require: (id) => {
  if (id in mocks) return mocks[id];
  if (id === "@/modules/auth/lib/mobile-phone") return load("modules/auth/lib/mobile-phone.ts");
  return require(id);
 } });
 return mod.exports;
}
function harness(user = { id: "actual-user" }) {
 const writes = [];
 const action = load("modules/users/server/self-profile.actions.ts", {
  "@/modules/auth/server/auth-guards": { getActualAuthenticatedUser: async () => user },
  "@/lib/prisma": { prisma: { user: { update: async (query) => writes.push(query) } } },
  "next/cache": { revalidatePath: () => {} },
 }).updateMyPhoneAction;
 return { action, writes };
}
test("phone edit uses actual authenticated identity, never a posted recipient ID", async () => {
 const h = harness(); const data = new FormData(); data.set("phone", "+52 (55) 1234-5678"); data.set("userId", "victim");
 assert.equal((await h.action(data)).status, "success");
 assert.equal(h.writes.length, 1);
 assert.equal(h.writes[0].where.id, "actual-user");
 assert.deepEqual(Object.keys(h.writes[0].data), ["phone"]);
 assert.equal(h.writes[0].data.phone, "+525512345678");
});
test("anonymous and invalid phone updates leave stored data untouched", async () => {
 for (const [user, phone] of [[null, "+525512345678"], [{ id: "actual-user" }, ""], [{ id: "actual-user" }, "555555"]]) {
  const h = harness(user); const data = new FormData(); data.set("phone", phone);
  assert.equal((await h.action(data)).status, "error"); assert.equal(h.writes.length, 0);
 }
});
function callbackHarness(user = { role: "PARENT", accessRoleId: null, accessRole: null }) {
 return load("app/(auth)/auth/redirect/route.ts", {
  "next/server": { NextResponse: { redirect: (url) => ({ url: url.toString(), cookies: { delete() {} } }) } },
  "@/lib/auth": { auth: { api: { getSession: async () => user ? { user: { email: "test@example.com" } } : null } } },
  "@/lib/prisma": { prisma: { user: { findUnique: async () => user } } },
  "@/modules/auth/permissions/permission-catalog": { legacyRolePermissions: { PARENT: [], ADMIN: ["dashboard.access"] } },
  "@/modules/auth/lib/google-invitation-flow": { GOOGLE_INVITATION_COOKIE: "invitation" },
  "@/modules/auth/lib/google-phone-proof": { GOOGLE_PHONE_COOKIE: "phone" },
 }).GET;
}
test("Google callback preserves self-profile destination without accepting external or user-ID destinations", async () => {
 const get = callbackHarness();
 const response = await get(new Request("https://koru.example/auth/redirect?returnTo=%2Fmis-datos"));
 assert.equal(response.url, "https://koru.example/mis-datos");
 for (const target of ["https://evil.example", "//evil.example", "/mis-datos?userId=victim"]) {
  const response = await get(new Request("https://koru.example/auth/redirect?returnTo=" + encodeURIComponent(target)));
  assert.equal(response.url, "https://koru.example/family-dashboard");
 }
});
test("Google callback keeps existing dashboard, family and anonymous default destinations", async () => {
 for (const [user, path] of [[{ role: "ADMIN", accessRoleId: null, accessRole: null }, "/dashboard"], [{ role: "PARENT", accessRoleId: null, accessRole: null }, "/family-dashboard"], [null, "/sign-in"]]) {
  const response = await callbackHarness(user)(new Request("https://koru.example/auth/redirect"));
  assert.equal(response.url, "https://koru.example" + path);
 }
});
test("self-profile page requires actual session and returns through sign-in to its own route", () => {
 const page = readFileSync(new URL("../../src/app/(account)/mis-datos/page.tsx", import.meta.url), "utf8");
 assert.match(page, /getActualAuthenticatedUser/);
 assert.match(page, /sign-in\?returnTo=%2Fmis-datos/);
 assert.match(page, /where: \{ id: user.id \}/);
});

function loginHarness({ fail = false, googleEnabled = true, socialUrl = "https://google.example/login" } = {}) {
 const calls = [];
 const actions = load("modules/auth/server/auth-actions.ts", {
  "next/headers": { headers: async () => new Headers(), cookies: async () => ({}) },
  "next/navigation": { redirect: (path) => { throw new Error("REDIRECT:" + path); } },
  "@/lib/auth": { auth: { api: { signInEmail: async () => { if (fail) throw Error("wrong password"); }, signInSocial: async (input) => { calls.push(input); if (fail) throw Error("oauth failed"); return { url: socialUrl }; } } } },
  "@/lib/env": { env: { BETTER_AUTH_URL: "https://koru.example", GOOGLE_CLIENT_ID: googleEnabled ? "id" : undefined, GOOGLE_CLIENT_SECRET: googleEnabled ? "secret" : undefined } },
  "@/lib/prisma": { prisma: { user: { findUnique: async () => ({ role: "PARENT", accessRoleId: null, accessRole: null }) } } },
  "@/modules/auth/permissions/permission-catalog": { legacyRolePermissions: { PARENT: [] } },
  "@/modules/auth/lib/google-invitation-flow": {},
  "@/modules/auth/lib/google-phone-proof": {},
  "@/modules/users/server/user-invitation-token": {},
  "@/modules/users/server/users.repository": { normalizeInvitationEmail: (value) => value.toLowerCase() },
 });
 return { actions, calls };
}
function loginData(returnTo = "/mis-datos", password = "password123") {
 const data = new FormData(); data.set("email", "user@example.com"); data.set("password", password);
 if (returnTo) data.set("returnTo", returnTo);
 return data;
}
test("failed password login preserves own-profile destination and existing errors without a destination", async () => {
 for (const returnTo of ["/mis-datos", null]) for (const invalid of [true, false]) {
  const { actions } = loginHarness({ fail: true });
  await assert.rejects(actions.signInAction(loginData(returnTo, invalid ? "short" : "password123")), (error) => {
   const url = new URL(error.message.slice("REDIRECT:".length), "https://koru.example");
   assert.equal(url.pathname, "/sign-in");
   assert.equal(url.searchParams.get("error"), invalid ? "Datos de acceso invalidos." : "Email o password incorrectos.");
   assert.equal(url.searchParams.get("returnTo"), returnTo);
   return true;
  });
 }
});
test("Google setup and provider failures keep profile destination including provider error callback", async () => {
 for (const options of [{ googleEnabled: false }, { fail: true }]) {
  const { actions } = loginHarness(options);
  await assert.rejects(actions.signInGoogleAction(loginData()), (error) => {
   const url = new URL(error.message.slice("REDIRECT:".length), "https://koru.example");
   assert.equal(url.searchParams.get("returnTo"), "/mis-datos"); return true;
  });
 }
 for (const returnTo of ["/mis-datos", null]) {
  const { actions, calls } = loginHarness();
  await assert.rejects(actions.signInGoogleAction(loginData(returnTo)), /REDIRECT:https:\/\/google.example\/login/);
  const url = new URL(calls[0].body.errorCallbackURL);
  assert.equal(url.pathname, "/sign-in");
  assert.equal(url.searchParams.get("returnTo"), returnTo);
 }
 const { actions } = loginHarness({ socialUrl: "" });
 await assert.rejects(actions.signInGoogleAction(loginData()), /returnTo=%2Fmis-datos/);
});
test("successful password login returns to profile and keeps ordinary family default", async () => {
 for (const [returnTo, destination] of [["/mis-datos", "/mis-datos"], [null, "/family-dashboard"]]) {
  await assert.rejects(loginHarness().actions.signInAction(loginData(returnTo)), { message: "REDIRECT:" + destination });
 }
});
