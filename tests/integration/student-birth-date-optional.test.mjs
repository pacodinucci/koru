import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
const require = createRequire(import.meta.url);
function load(path, dependencies = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Date, require(name) { if (!(name in dependencies)) throw Error(name); return dependencies[name]; } });
  return module.exports;
}
const jsx = (type, props) => ({ type, props });
const runtime = { jsx, jsxs: jsx };
const origin = { childName: "Ana López", answers: { birthDate: "2017-04-02" } };
test("admission matching never infers a birthdate, while dated students retain matching rules", () => {
  const { matchesAdmissionStudent } = load("src/modules/family-dashboard/lib/admission-prefill.ts");
  assert.equal(matchesAdmissionStudent(origin, { firstName: "Ana", lastName: "López", birthDate: null }), false);
  assert.equal(matchesAdmissionStudent(origin, { firstName: "Ana", lastName: "López", birthDate: new Date("2017-04-02") }), true);
  assert.equal(matchesAdmissionStudent(origin, { firstName: "Ana", lastName: "López", birthDate: new Date("2018-04-02") }), false);
});
for (const birthDate of [null, new Date("2017-04-02")]) {
  test(`dashboard DTO preserves ${birthDate ? "existing date" : "missing date as null"}`, async () => {
    const { DashboardStudentsView } = load("src/modules/students/views/dashboard-students-view.tsx", {
      "react/jsx-runtime": runtime,
      "@/modules/students/components/dashboard-students-client": { DashboardStudentsClient: "students" },
      "@/modules/students/server/students.repository": { async listStudentsForViewer() { return [{ id: "student", firstName: "Ana", lastName: "", birthDate, updatedAt: new Date("2026-09-02"), group: { teacherResponsibilities: [] }, guardians: [] }]; }, async listStudentGroups() { return []; } },
      "@/modules/students/lib/group-teachers": { getTeachersFromGroupResponsibilities() { return []; } },
    });
    const tree = await DashboardStudentsView({ user: { id: "admin" } });
    assert.equal(tree.props.students[0].birthDate, birthDate?.toISOString() ?? null);
    assert.equal(tree.props.students[0].firstName, "Ana");
  });
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node && typeof node === "object") return text(node.props?.children);
  return node == null ? "" : String(node);
}
for (const birthDate of [null, new Date("2017-04-02")]) test(`questionnaire displays ${birthDate ? "existing date" : "Sin datos without epoch date"}`, async () => {
  const components = (names) => Object.fromEntries(names.map(name => [name, name]));
  const page = load("src/app/(family-dashboard)/family-dashboard/cuestionario-ingreso/[studentId]/page.tsx", {
    "react/jsx-runtime": runtime,
    "next/link": { default: "link" }, "next/navigation": { notFound() { throw Error("not_found"); } },
    "@/components/ui/button": components(["Button"]),
    "@/components/ui/card": components(["Card", "CardContent", "CardHeader", "CardTitle"]),
    "@/components/ui/sidebar": components(["SidebarInset", "SidebarProvider"]),
    "@/lib/prisma": { prisma: { student: { async findFirst() { return { id: "student", firstName: "Ana", lastName: "", birthDate, guardians: [] }; } } } },
    "@/modules/family-dashboard/components/family-dashboard-header": components(["FamilyDashboardHeader"]),
    "@/modules/family-dashboard/components/family-sidebar": components(["FamilySidebar"]),
    "@/modules/family-dashboard/lib/admission-questionnaire": { readQuestionnaireAnswers: value => value },
    "@/modules/family-dashboard/lib/admission-prefill": load("src/modules/family-dashboard/lib/admission-prefill.ts"),
    "@/modules/family-dashboard/server/admission-prefill.repository": { async getAdmissionPrefill() { return null; } },
    "@/modules/family-dashboard/server/family-dashboard-access": { async requireFamilyDashboardAccess() { return { viewer: {}, familyUser: { familyId: "family" } }; } },
    "@/modules/family-dashboard/views/admission-questionnaire-form": components(["AdmissionQuestionnaireForm"]),
  }).default;
  const output = text(await page({ params: Promise.resolve({ studentId: "student" }) }));
  assert.ok(output.includes(`Fecha de nacimiento: ${birthDate ? birthDate.toLocaleDateString("es-AR") : "Sin datos"}`));
  assert.ok(!output.includes("1970"));
});
test("storage permits an unknown birthdate without changing surname nullability or existing records", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const student = schema.slice(schema.indexOf("model Student {"), schema.indexOf("model StudentReport {"));
  assert.match(student, /birthDate\s+DateTime\?/);
  assert.match(student, /lastName\s+String\s/);
  assert.equal(readFileSync("prisma/migrations/20260902120000_student_birth_date_optional/migration.sql", "utf8").trim(), 'ALTER TABLE "Student" ALTER COLUMN "birthDate" DROP NOT NULL;');
});
test("formal registration still rejects a missing birthdate and surname", () => {
  const { studentFormSchema } = load("src/modules/students/schemas/student.schema.ts", { zod: require("zod") });
  assert.equal(studentFormSchema.safeParse({ firstName: "Ana", lastName: "", birthDate: "", groupId: "group", status: "ACTIVE", guardians: [] }).success, false);
});
