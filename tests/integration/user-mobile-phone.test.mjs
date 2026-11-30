import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { posix } from "node:path";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const source = readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, { module: mod, exports: mod.exports, Buffer, Date, process, URL, URLSearchParams, require(id) {
    if (id in mocks) return mocks[id];
    if (id.startsWith("@/modules/auth/lib/")) return load(`modules/auth/lib/${id.split("/").at(-1)}.ts`);
    if (id.startsWith(".")) return load(`${posix.normalize(posix.join(posix.dirname(path), id))}.ts`);
    return require(id);
  } });
  return mod.exports;
}
const phoneLib = () => load("modules/auth/lib/mobile-phone.ts");

test("mobile phone accepts international display separators and stores a canonical string", () => {
  const { normalizeMobilePhone } = phoneLib();
  for (const value of ["+52 55 1234 5678", "+52 (55) 1234-5678", "+525512345678"]) assert.equal(normalizeMobilePhone(value), "+525512345678");
  assert.equal(normalizeMobilePhone("+123456789012345"), "+123456789012345");
});

test("missing and malformed mobile phones are rejected without country inference", () => {
  const { normalizeMobilePhone, MOBILE_PHONE_ERROR } = phoneLib();
  for (const value of [undefined, null, "", "   ", "5512345678", "+", "+0", "+01234", "+1234567890123456", "+52abc123", "+5255 ext 1", "+52.551234", 52551234]) assert.throws(() => normalizeMobilePhone(value), { message: MOBILE_PHONE_ERROR });
});

test("Google signup phone proof is signed, expires and is bound to its invitation", () => {
  const { createGooglePhoneProof, readGooglePhoneProof } = load("modules/auth/lib/google-phone-proof.ts");
  const proof = createGooglePhoneProof("invitation-a", "+52 55 1234 5678", "test-secret", 1000);
  assert.equal(readGooglePhoneProof(proof, "invitation-a", "test-secret", 1001), "+525512345678");
  for (const [value, token, secret, now] of [[proof, "other", "test-secret", 1001], [proof, "invitation-a", "wrong", 1001], [proof, "invitation-a", "test-secret", 601001], [`${proof}x`, "invitation-a", "test-secret", 1001], [null, "invitation-a", "test-secret", 1001]]) assert.throws(() => readGooglePhoneProof(value, token, secret, now));
});

function authHarness() {
  const reconciled = [];
  const config = load("lib/auth.ts", {
    "@better-auth/core/api": { createAuthMiddleware: (fn) => fn },
    "@better-auth/core/error": { APIError: { from: (_status, body) => new Error(body.message) } },
    "better-auth": { betterAuth: (options) => options },
    "better-auth/adapters/prisma": { prismaAdapter: () => ({}) },
    "better-auth/next-js": { nextCookies: () => ({}) },
    "@/lib/env": { env: { BETTER_AUTH_SECRET: "test-secret" } },
    "@/lib/prisma": { prisma: {} },
    "@/modules/users/server/users.repository": {
      normalizeInvitationEmail: (email) => email.toLowerCase(),
      requireSignupUserInvitationByEmail: async (email, token) => { if (token !== "invitation-a") throw new Error("bad invitation"); return { email, status: "PENDING", role: "TEACHER", familyId: null, expiresAt: new Date(Date.now() + 60000) }; },
      reconcileUserInvitationAfterSignup: async (...args) => reconciled.push(args),
    },
    "@/modules/auth/lib/google-invitation-flow": { getGoogleInvitationToken: (cookie) => cookie?.includes("invitation-a") ? "invitation-a" : null, assertGoogleInvitationCanCreateUser: (_email, invitation) => ({ role: invitation.role, familyId: invitation.familyId }) },
  }).auth;
  return { config, reconciled };
}

test("Better Auth enforces mobile at persistence for email and hides it from unrelated output", async () => {
  const { config } = authHarness();
  assert.equal(config.user.additionalFields.phone.required, false);
  assert.equal(config.user.additionalFields.phone.returned, false);
  const before = config.databaseHooks.user.create.before;
  const context = { path: "/sign-up/email", body: { invitationToken: "invitation-a" }, headers: new Headers() };
  for (const phone of [undefined, null, "", "5512345678"]) assert.equal(await before({ email: "new@example.com", phone }, context), false);
  assert.equal((await before({ email: "new@example.com", phone: "+52 55 1234 5678" }, context)).data.phone, "+525512345678");
  assert.equal(await before({ email: "new@example.com", phone: "+525512345678" }, null), false);
});

test("Google creation requires both valid invitation and signed mobile, preserving role reconciliation", async () => {
  const { config, reconciled } = authHarness();
  const { createGooglePhoneProof, GOOGLE_PHONE_COOKIE } = load("modules/auth/lib/google-phone-proof.ts");
  const proof = createGooglePhoneProof("invitation-a", "+525512345678", "test-secret");
  const context = { path: "/callback/google", headers: new Headers({ cookie: `koru_google_invitation=invitation-a; ${GOOGLE_PHONE_COOKIE}=${proof}` }) };
  const result = await config.databaseHooks.user.create.before({ email: "new@example.com" }, context);
  assert.equal(result.data.phone, "+525512345678");
  assert.equal(result.data.role, "TEACHER");
  assert.equal(await config.databaseHooks.user.create.before({ email: "new@example.com" }, { ...context, headers: new Headers({ cookie: "koru_google_invitation=invitation-a" }) }), false);
  await config.databaseHooks.user.create.after({ email: "new@example.com" }, context);
  assert.equal(reconciled.length, 1);
});

function actionHarness(existing = false) {
  const calls = { signup: [], signin: [], social: [], reconciled: [], cookies: [] };
  const redirects = (path) => { throw new Error(`REDIRECT:${path}`); };
  const actions = load("modules/auth/server/auth-actions.ts", {
    "next/headers": { headers: async () => new Headers(), cookies: async () => ({ set: (...args) => calls.cookies.push(args), delete: () => {} }) },
    "next/navigation": { redirect: redirects },
    "@/lib/auth": { auth: { api: { signUpEmail: async (args) => calls.signup.push(args), signInEmail: async (args) => calls.signin.push(args), signInSocial: async (args) => { calls.social.push(args); return { url: "https://google.example/authorize" }; } } } },
    "@/lib/env": { env: { GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test", BETTER_AUTH_URL: "https://koru.example", BETTER_AUTH_SECRET: "test-secret" } },
    "@/lib/prisma": { prisma: { user: { findUnique: async ({ select }) => select.role ? { role: "PARENT", accessRoleId: null, accessRole: null } : existing ? { id: "legacy-user" } : null }, userInvitation: { findFirst: async () => ({ email: "new@example.com" }) } } },
    "@/modules/auth/permissions/permission-catalog": { legacyRolePermissions: { PARENT: [] } },
    "@/modules/users/server/user-invitation-token": { hashInvitationToken: (value) => value },
    "@/modules/users/server/users.repository": { normalizeInvitationEmail: (value) => value.toLowerCase(), requireSignupUserInvitationByEmail: async () => ({ status: "PENDING", email: "new@example.com" }), reconcileUserInvitationAfterSignup: async (...args) => calls.reconciled.push(args) },
  });
  return { actions, calls };
}
function form(phone) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: "Test User", email: "new@example.com", password: "password123", confirmPassword: "password123", invitationToken: "invitation-a" })) data.set(key, value);
  if (phone !== undefined) data.set("phone", phone);
  return data;
}

test("email and Google signup actions reject absent mobile before creating accounts or starting OAuth", async () => {
  for (const action of ["signUpAction", "signUpGoogleAction"]) {
    for (const phone of [undefined, "", "   ", "5512345678"]) {
      const { actions, calls } = actionHarness();
      const state = await actions[action]({ error: null }, form(phone));
      assert.ok(state.fieldErrors.phone);
      assert.equal(calls.signup.length + calls.social.length + calls.signin.length + calls.reconciled.length + calls.cookies.length, 0);
    }
  }
});

test("email creation persists normalized mobile; legacy invitation linking still works without phone", async () => {
  const fresh = actionHarness();
  await assert.rejects(fresh.actions.signUpAction({ error: null }, form("+52 55 1234 5678")), /REDIRECT:\/family-dashboard/);
  assert.equal(fresh.calls.signup[0].body.phone, "+525512345678");
  const legacy = actionHarness(true);
  await assert.rejects(legacy.actions.signUpAction({ error: null }, form()), /REDIRECT:\/family-dashboard/);
  assert.equal(legacy.calls.signup.length, 0);
  assert.equal(legacy.calls.signin.length, 1);
  assert.equal(legacy.calls.reconciled.length, 1);
});

test("Google action carries signed mobile through a short-lived HttpOnly cookie", async () => {
  const { actions, calls } = actionHarness();
  await assert.rejects(actions.signUpGoogleAction({ error: null }, form("+52 55 1234 5678")), /REDIRECT:https:\/\/google.example/);
  const { readGooglePhoneProof, GOOGLE_PHONE_COOKIE } = load("modules/auth/lib/google-phone-proof.ts");
  const entry = calls.cookies.find(([name]) => name === GOOGLE_PHONE_COOKIE);
  assert.equal(readGooglePhoneProof(entry[1], "invitation-a", "test-secret"), "+525512345678");
  assert.equal(entry[2].httpOnly, true);
  assert.equal(entry[2].sameSite, "lax");
  assert.equal(entry[2].maxAge, 600);
});

test("additive migration preserves legacy accounts and does not rewrite other phone records", () => {
  const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
  const user = schema.match(/model User \{([\s\S]*?)\n\}/)[1];
  assert.match(user, /\bphone\s+String\?\s*\n/);
  const sql = readFileSync(new URL("../../prisma/migrations/20261204120000_user_mobile_phone/migration.sql", import.meta.url), "utf8");
  assert.equal(sql.trim(), 'ALTER TABLE "user" ADD COLUMN "phone" TEXT;');
});


test("creation forms expose required mobile inputs for both providers, but not legacy linking", async () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { SignupForms } = load("modules/auth/components/signup-forms.tsx", {
    "next/image": { default: (props) => React.createElement("img", props) },
    "@/modules/auth/server/auth-actions": { signUpAction: async () => ({ error: null }), signUpGoogleAction: async () => ({ error: null }) },
  });
  const html = renderToStaticMarkup(React.createElement(SignupForms, { invitationToken: "invitation-a" }));
  const phones = [...html.matchAll(/<input[^>]+name="phone"[^>]*>/g)];
  assert.equal(phones.length, 2);
  for (const [input] of phones) {
    assert.match(input, /type="tel"/);
    assert.match(input, /autoComplete="tel"/);
    assert.match(input, /required=""/);
    assert.match(input, /aria-describedby=/);
  }
  assert.equal((html.match(/Teléfono móvil/g) ?? []).length, 2, html);
  assert.match(html, /futura conexión con WhatsApp/);
  const legacy = renderToStaticMarkup(React.createElement(SignupForms, { invitationToken: "invitation-a", existingAccount: true }));
  assert.doesNotMatch(legacy, /name="phone"/);
});

test("generic profile updates reject mobile explicitly instead of silently dropping all fields", async () => {
  const { config } = authHarness();
  for (const phone of ["+525512345678", null, ""]) {
    await assert.rejects(config.hooks.before({ path: "/update-user", body: { name: "Changed name", phone } }), { message: "El teléfono móvil no se puede modificar desde este formulario." });
  }
  assert.equal(await config.hooks.before({ path: "/update-user", body: { name: "Changed name" } }), undefined);
});
