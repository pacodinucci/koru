// Disposable PostgreSQL cluster only. Never uses DATABASE_URL or project secrets.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join, posix, resolve } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import pg from "pg";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const require = createRequire(import.meta.url);
const root = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "../..");
const temp = mkdtempSync(join(root, ".tmp-user-mobile-pg-"));
let started = false;
let client;
let prisma;
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 120000 });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${result.error?.message ?? ""}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
function load(path, mocks = {}, sourceOverride) {
  const source = sourceOverride ?? readFileSync(join(root, "src", path), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, { module: mod, exports: mod.exports, Buffer, Date, require(id) {
    if (id in mocks) return mocks[id];
    if (id.startsWith("@/modules/auth/lib/")) return load(`modules/auth/lib/${id.split("/").at(-1)}.ts`);
    if (id.startsWith(".")) return load(`${posix.normalize(posix.join(posix.dirname(path), id))}.ts`);
    return require(id);
  } });
  return mod.exports;
}

try {
  run("initdb", ["-D", temp, "-U", "mobile_test", "--auth=trust", "--no-locale", "--encoding=UTF8"]);
  const port = await new Promise((done, reject) => {
    const socket = createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => { const { port } = socket.address(); socket.close(() => done(port)); });
  });
  run("pg_ctl", ["-D", temp, "-l", join(temp, "server.log"), "-o", `-p ${port} -h 127.0.0.1`, "-w", "start"]);
  started = true;
  const url = `postgresql://mobile_test@127.0.0.1:${port}/postgres`;
  run(process.execPath, ["node_modules/prisma/build/index.js", "db", "push"], { ...process.env, DATABASE_URL: url });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  client = new pg.Client({ connectionString: url });
  await client.connect();

  const family = await prisma.family.create({ data: { name: "Legacy family" } });
  await client.query('ALTER TABLE "user" DROP COLUMN "phone"');
  await client.query('INSERT INTO "user" (id, name, email, role, "emailVerified", "createdAt", "updatedAt", "familyId") VALUES ($1, $2, $3, $4, false, now(), now(), $5)', ["legacy", "Legacy User", "legacy@example.com", "PARENT", family.id]);
  await client.query(readFileSync(join(root, "prisma/migrations/20261204120000_user_mobile_phone/migration.sql"), "utf8"));
  const legacy = await prisma.user.findUnique({ where: { id: "legacy" } });
  assert.equal(legacy.phone, null);
  assert.equal(legacy.familyId, family.id);
  assert.equal(legacy.name, "Legacy User");
  await prisma.account.create({ data: { id: "legacy-credential", userId: legacy.id, accountId: legacy.id, providerId: "credential", password: await hashPassword("password123") } });
  console.log("PASS A2: additive migration leaves legacy phone NULL and preserves account/family data");

  let reconciliations = 0;
  const authMocks = {
    "@better-auth/core/api": { createAuthMiddleware },
    "@better-auth/core/error": { APIError },
    "better-auth": { betterAuth },
    "better-auth/adapters/prisma": { prismaAdapter },
    "better-auth/next-js": { nextCookies: () => ({ id: "test-no-next-cookies" }) },
    "@/lib/env": { env: { BETTER_AUTH_SECRET: "isolated-test-secret-at-least-32-characters", BETTER_AUTH_URL: "http://127.0.0.1:3000" } },
    "@/lib/prisma": { prisma },
    "@/modules/users/server/users.repository": {
      normalizeInvitationEmail: (value) => value.toLowerCase(),
      requireSignupUserInvitationByEmail: async (email, token) => {
        if (token !== "test-invitation") throw new Error("invalid invitation");
        return { email, role: "PARENT", familyId: family.id, status: "PENDING", expiresAt: new Date(Date.now() + 60000) };
      },
      reconcileUserInvitationAfterSignup: async () => { reconciliations++; },
    },
  };
  const auth = load("lib/auth.ts", authMocks).auth;
  const counts = async () => ({ users: await prisma.user.count(), accounts: await prisma.account.count(), sessions: await prisma.session.count(), families: await prisma.family.count(), jobs: await prisma.invitationDeliveryJob.count(), reconciliations });
  const before = await counts();
  const signupRequest = (body) => auth.handler(new Request("http://127.0.0.1:3000/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:3000" },
    body: JSON.stringify(body),
  }));
  for (const phone of [undefined, null, "", "   ", "5512345678", "+5255 ext 1"]) {
    const response = await signupRequest({ name: "New User", email: "new@example.com", password: "password123", invitationToken: "test-invitation", ...(phone === undefined ? {} : { phone }) });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.code, "INVALID_MOBILE_PHONE");
    assert.equal(body.message, load("modules/auth/lib/mobile-phone.ts").MOBILE_PHONE_ERROR);
    assert.deepEqual(await counts(), before);
  }
  console.log("PASS A3: real Better Auth rejects absent/invalid mobile with exact 400/code/message and no persisted side effects");

  const signup = await signupRequest({ name: "New User", email: "new@example.com", password: "password123", invitationToken: "test-invitation", phone: "+52 55 1234 5678" });
  assert.equal(signup.status, 200, await signup.clone().text());
  const created = await prisma.user.findUnique({ where: { email: "new@example.com" } });
  assert.equal(created.phone, "+525512345678");
  assert.equal(reconciliations, 1);
  assert.equal("phone" in (await signup.json()).user, false);
  console.log("PASS A4: real Better Auth/Prisma signup persists canonical mobile without exposing it in output");

  const signin = await auth.api.signInEmail({ asResponse: true, body: { email: "legacy@example.com", password: "password123" } });
  assert.equal(signin.status, 200);
  assert.equal("phone" in (await signin.json()).user, false);
  const cookies = signin.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
  const headers = new Headers({ cookie: cookies });
  const session = await auth.api.getSession({ headers });
  assert.equal(session.user.id, "legacy");
  assert.equal("phone" in session.user, false);
  const updateRequest = (instance, body) => instance.handler(new Request("http://127.0.0.1:3000/api/auth/update-user", {
    method: "POST", headers: { cookie: cookies, "Content-Type": "application/json", Origin: "http://127.0.0.1:3000" }, body: JSON.stringify(body),
  }));
  const baselineAuth = load("lib/auth.ts", authMocks, run("git", ["show", "HEAD:src/lib/auth.ts"])).auth;
  const original = await prisma.user.findUnique({ where: { id: "legacy" }, select: { name: true, phone: true } });
  const baselineUpdate = await updateRequest(baselineAuth, { name: "Baseline changed", phone: "+14155552671" });
  const baselineBody = await baselineUpdate.json();
  const baselineAfter = await prisma.user.findUnique({ where: { id: "legacy" }, select: { name: true, phone: true } });
  assert.equal(baselineUpdate.status, 200);
  assert.equal(baselineAfter.name, "Baseline changed");
  assert.equal(baselineAfter.phone, null);
  console.log("BASELINE mixed update:", JSON.stringify({ status: baselineUpdate.status, body: baselineBody, before: original, after: baselineAfter }));
  await prisma.user.update({ where: { id: "legacy" }, data: { name: original.name } });
  for (const phone of ["+14155552671", null, ""]) {
    const rejected = await updateRequest(auth, { name: "Must not be silently discarded", phone });
    const rejectedBody = await rejected.json();
    assert.equal(rejected.status, 400);
    assert.equal(rejectedBody.code, "MOBILE_PHONE_NOT_EDITABLE");
    assert.equal(rejectedBody.message, "El teléfono móvil no se puede modificar desde este formulario.");
    const unchanged = await prisma.user.findUnique({ where: { id: "legacy" }, select: { name: true, phone: true } });
    assert.deepEqual(unchanged, original);
    console.log("CANDIDATE mixed update:", JSON.stringify({ status: rejected.status, body: rejectedBody, before: original, after: unchanged }));
  }
  const nameOnly = await updateRequest(auth, { name: "Updated legacy user" });
  assert.equal(nameOnly.status, 200);
  assert.equal((await prisma.user.findUnique({ where: { id: "legacy" } })).name, "Updated legacy user");
  console.log("PASS A5/A7: legacy sign-in/session works with NULL mobile; mixed updates fail explicitly and atomically, name-only updates still succeed");
  console.log("ALL isolated PostgreSQL/Better Auth probes passed; real Google OAuth and browser interaction not exercised");
} finally {
  await prisma?.$disconnect();
  await client?.end();
  if (started) run("pg_ctl", ["-D", temp, "-m", "fast", "-w", "stop"]);
  rmSync(temp, { recursive: true, force: true });
}
