import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
function harness({ authorized = true, family = true, group = true, failure = false } = {}) {
  const calls = { permissions: [], reads: [], writes: [], paths: [] };
  const dependencies = {
    zod: require("zod"),
    "next/cache": { revalidatePath(path) { calls.paths.push(path); } },
    "@/modules/auth/server/auth-guards": { async requirePermission(permission) { calls.permissions.push(permission); if (!authorized) throw Error("forbidden"); } },
    "@/lib/prisma": { prisma: {
      family: { async findUnique(query) { calls.reads.push(query); return family ? { id: "family" } : null; } },
      studentGroup: { async findFirst(query) { calls.reads.push(query); assert.deepEqual(JSON.parse(JSON.stringify(query.where)), { id: "group", isActive: true }); return group ? { id: "group" } : null; } },
      student: { async create(query) { if (failure) throw Error("database unavailable"); calls.writes.push(query.data); return { id: "student" }; } },
    } },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync("src/modules/families/server/family-students.actions.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, console: { error() {} }, require(name) { if (!(name in dependencies)) throw Error(`Unexpected dependency: ${name}`); return dependencies[name]; } });
  return { calls, action: module.exports.createFamilyStudentAction };
}
function form(overrides = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ familyId: "family", name: "  Ana María López  ", groupId: "group", ...overrides })) if (value !== null) data.set(key, value);
  return data;
}
const initial = { message: null };
const plain = (value) => JSON.parse(JSON.stringify(value));

test("authorization is mandatory before any reads or writes", async () => {
  const { calls, action } = harness({ authorized: false });
  await assert.rejects(action(initial, form()), /forbidden/);
  assert.deepEqual(calls, { permissions: ["families.manage"], reads: [], writes: [], paths: [] });
});

test("only entered name and active group create a draft in the supplied family without side effects", async () => {
  const { calls, action } = harness();
  assert.deepEqual(plain(await action(initial, form())), { success: true, message: "Alumno creado correctamente." });
  assert.deepEqual(calls.permissions, ["families.manage"]);
  assert.deepEqual(plain(calls.reads[0].where), { id: "family" });
  assert.deepEqual(plain(calls.writes), [{ firstName: "Ana María López", lastName: "", birthDate: null, familyId: "family", groupId: "group", recordStatus: "DRAFT" }]);
  assert.deepEqual(calls.paths, ["/dashboard/families/family", "/dashboard/families", "/dashboard/students", "/family-dashboard", "/family-dashboard/registro-alumno", "/family-dashboard/expediente"]);
});

for (const field of ["familyId", "name", "groupId"]) for (const value of [null, "", "   "]) {
  test(`missing or blank ${field}: ${JSON.stringify(value)} rejects without persistence or revalidation`, async () => {
    const { calls, action } = harness();
    assert.deepEqual(plain(await action(initial, form({ [field]: value }))), { success: false, message: "Completá el nombre del alumno y seleccioná una familia y un grupo." });
    assert.deepEqual(calls, { permissions: ["families.manage"], reads: [], writes: [], paths: [] });
  });
}
for (const [options, message] of [
  [{ family: false }, "No encontramos la familia."],
  [{ group: false }, "El grupo seleccionado no está disponible."],
]) test(`invalid family or inactive/missing group: ${message}`, async () => {
  const { calls, action } = harness(options);
  assert.deepEqual(plain(await action(initial, form())), { success: false, message });
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.paths.length, 0);
});

test("a persistence failure returns actionable feedback without revalidation", async () => {
  const { calls, action } = harness({ failure: true });
  assert.deepEqual(plain(await action(initial, form())), { success: false, message: "No pudimos crear el alumno. Intentá nuevamente." });
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.paths.length, 0);
});
