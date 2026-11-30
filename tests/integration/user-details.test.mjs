import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function harness(allowed = true, record = null) {
  const calls = [];
  const source = readFileSync(new URL("../../src/modules/users/server/user-details.actions.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(output, { module: mod, exports: mod.exports, require(id) {
    if (id === "@/modules/auth/server/auth-guards") return { requirePermission: async (permission) => { calls.push(permission); if (!allowed) throw new Error("forbidden"); } };
    if (id === "@/lib/prisma") return { prisma: { user: { findUnique: async (query) => { calls.push(JSON.parse(JSON.stringify(query))); return record; } } } };
    return require(id);
  } });
  return { action: mod.exports.getUserDetailsAction, calls };
}

test("user details requires users.view before accessing personal data", async () => {
  const { action, calls } = harness(false);
  await assert.rejects(action("user-a"), /forbidden/);
  assert.deepEqual(calls, ["users.view"]);
});

test("user details selects only allowed fields and serializes the creation date", async () => {
  const user = { id: "user-a", name: "Test User", email: "test@example.com", phone: null, image: null, role: "PARENT", accessRole: null, family: { name: "Test Family" }, createdAt: new Date("2026-11-23T12:00:00Z") };
  const { action, calls } = harness(true, user);
  const result = await action("user-a");
  assert.equal(result.phone, null);
  assert.equal(result.family.name, "Test Family");
  assert.equal(result.createdAt, "2026-11-23T12:00:00.000Z");
  assert.deepEqual(calls, ["users.view", { where: { id: "user-a" }, select: { id: true, name: true, email: true, phone: true, image: true, role: true, createdAt: true, accessRole: { select: { name: true } }, family: { select: { name: true } } } }]);
});

test("missing users return null and invalid IDs never reach the database", async () => {
  const { action, calls } = harness();
  assert.equal(await action("deleted-user"), null);
  for (const id of ["", null, 42, " "]) await assert.rejects(action(id));
  assert.equal(calls.filter((call) => typeof call === "object").length, 1);
});
