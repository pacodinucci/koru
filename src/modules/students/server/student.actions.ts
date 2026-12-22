"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/modules/auth/server/auth-guards";
import { notifyStudentRecordChanges } from "@/modules/students/server/student-record-notification.service";
import { studentFormSchema, type StudentFormInput } from "@/modules/students/schemas/student.schema";
import {
  listStudentGroups,
  listStudentsForViewer,
  updateStudentRecordStatus,
  updateStudentGroup,
} from "@/modules/students/server/students.repository";

export async function listStudentsForAdminAction() {
  const user = await requirePermission("students.manage");
  return listStudentsForViewer(user);
}

export async function listStudentGroupsAction() {
  const user = await requirePermission("students.manage");
  return listStudentGroups(user);
}

export async function saveStudentAction(input: StudentFormInput) {
  await requirePermission("students.manage");
  const parsed = studentFormSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return { ok: false, error: "student_admin_flow_disabled" };
}

export async function updateStudentGroupAction(input: { studentId: string; groupId: string }) {
  const user = await requirePermission("students.manage");
  if (!input || typeof input.studentId !== "string" || !input.studentId.trim()
    || typeof input.groupId !== "string" || !input.groupId.trim()) {
    return { ok: false, error: "Seleccioná un grupo válido." };
  }
  const result = await updateStudentGroup(input.studentId, input.groupId, user);
  if (result.count === 0) {
    return { ok: false, error: "No se pudo cambiar el grupo. Verificá que el alumno y el grupo estén disponibles." };
  }
  revalidatePath("/dashboard", "layout");
  revalidatePath("/family-dashboard", "layout");
  return { ok: true };
}

export async function updateStudentRecordStatusAction(formData: FormData) {
  const user = await requirePermission("students.manage");
  const studentId = formData.get("studentId");
  const recordStatus = formData.get("recordStatus");
  if (typeof studentId !== "string" || (recordStatus !== "SUBMITTED" && recordStatus !== "REVIEWED" && recordStatus !== "NEEDS_CHANGES")) return;
  const result = await updateStudentRecordStatus(studentId, recordStatus, user);
  if (result.count === 0) return;
  try {
    if (recordStatus === "NEEDS_CHANGES") {
      await notifyStudentRecordChanges(studentId, user);
    }
  } finally {
    revalidatePath("/dashboard/students");
    revalidatePath(`/dashboard/students/${studentId}`);
    revalidatePath("/family-dashboard");
    revalidatePath("/family-dashboard/expediente");
  }
}
