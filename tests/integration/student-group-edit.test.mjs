import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks) {
  const source = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: (id) => mocks[id] ?? require(id) });
  return mod.exports;
}

function actionHarness({ permitted = true, count = 1 } = {}) {
  const writes = [], paths = [], permissions = [];
  const actions = load("src/modules/students/server/student.actions.ts", {
    "next/cache": { revalidatePath: (...args) => paths.push(args) },
    "@/modules/auth/server/auth-guards": { requirePermission: async (key) => { permissions.push(key); if (!permitted) throw Error("forbidden"); return { id: "admin", role: "ADMIN" }; } },
    "@/modules/students/schemas/student.schema": {},
    "@/modules/students/server/student-record-notification.service": {},
    "@/modules/students/server/students.repository": { updateStudentGroup: async (...args) => { writes.push(args); return { count }; } },
  });
  return { actions, writes, paths, permissions };
}

test("group changes require students.manage and refresh dependent views only after saving", async () => {
  const h = actionHarness();
  const result = await h.actions.updateStudentGroupAction({ studentId: "student-1", groupId: "group-2" });
  assert.equal(result.ok, true);
  assert.deepEqual(h.permissions, ["students.manage"]);
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0][0], "student-1");
  assert.equal(h.writes[0][1], "group-2");
  assert.equal(h.writes[0][2].id, "admin");
  assert.deepEqual(h.paths, [["/dashboard", "layout"], ["/family-dashboard", "layout"]]);
});

test("invalid, forbidden and inaccessible changes leave data and cache unchanged", async () => {
  for (const input of [null, {}, { studentId: "student-1", groupId: " " }, { studentId: 1, groupId: "group-2" }]) {
    const h = actionHarness();
    assert.equal((await h.actions.updateStudentGroupAction(input)).ok, false);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.paths, []);
  }
  const denied = actionHarness({ permitted: false });
  await assert.rejects(denied.actions.updateStudentGroupAction({ studentId: "s", groupId: "g" }), /forbidden/);
  assert.deepEqual(denied.writes, []);
  assert.deepEqual(denied.paths, []);
  const missing = actionHarness({ count: 0 });
  assert.equal((await missing.actions.updateStudentGroupAction({ studentId: "s", groupId: "g" })).ok, false);
  assert.deepEqual(missing.paths, []);
});

test("repository accepts only active groups in viewer scope and preserves other student fields", async () => {
  const writes = [], lookups = [];
  let available = false;
  const repository = load("src/modules/students/server/students.repository.ts", {
    "server-only": {},
    "@prisma/client": { UserRole: {} },
    "@/lib/prisma": { prisma: {
      studentGroup: { findFirst: async (query) => { lookups.push(query); return available ? { id: "group-2" } : null; } },
      student: { updateMany: async (query) => { writes.push(query); return { count: 1 }; } },
    } },
    "@/modules/students/lib/student-read-scope": {
      studentGroupWhereForViewer: () => ({ isActive: true, teacherResponsibilities: { some: { teacher: { is: { userId: "teacher" } } } } }),
      studentWhereForViewer: () => ({ status: "ACTIVE", group: { isActive: true } }),
    },
  });
  const viewer = { id: "teacher", role: "ADMIN_TEACHER" };
  assert.equal((await repository.updateStudentGroup("student-1", "group-2", viewer)).count, 0);
  assert.deepEqual(writes, []);
  available = true;
  assert.equal((await repository.updateStudentGroup("student-1", "group-2", viewer)).count, 1);
  assert.equal(lookups[0].where.id, "group-2");
  assert.equal(lookups[0].where.isActive, true);
  assert.equal(lookups[0].where.teacherResponsibilities.some.teacher.is.userId, "teacher");
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [{ where: { id: "student-1", status: "ACTIVE", group: { isActive: true } }, data: { groupId: "group-2" } }]);
});

test("record header shows group below name with permission-gated responsive editor", () => {
  const page = readFileSync("src/app/(dashboard)/dashboard/students/[id]/page.tsx", "utf8");
  assert.match(page, /<CardTitle>[\s\S]*?<\/CardTitle>[\s\S]*?student\.group\.name[\s\S]*?<StudentGroupDialog/);
  assert.match(page, /canManageGroup[\s\S]*?permissionKeys\.includes\("students.manage"\)/);
  const dialog = readFileSync("src/modules/students/components/student-group-dialog.tsx", "utf8");
  for (const token of ["ResponsiveDialogContent", "ResponsiveDialogTitle", "ResponsiveDialogDescription", "ResponsiveDialogBody", "ResponsiveDialogFooter", "updateStudentGroupAction", 'aria-label="Editar grupo"', 'role="alert"', "router.refresh()", "Guardar cambios", "Cancelar"]) assert.ok(dialog.includes(token), token);
  assert.match(dialog, /disabled=\{[^}]*pending/);
  assert.match(dialog, /setGroupId\(currentGroupId\)/);
});
