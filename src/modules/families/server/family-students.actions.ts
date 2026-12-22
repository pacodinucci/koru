"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/modules/auth/server/auth-guards";

export type CreateFamilyStudentState = { success?: boolean; message: string | null };

const studentSchema = z.object({
  familyId: z.string().trim().min(1),
  name: z.string().trim().min(1),
  groupId: z.string().trim().min(1),
});

export async function createFamilyStudentAction(
  _previousState: CreateFamilyStudentState,
  formData: FormData,
): Promise<CreateFamilyStudentState> {
  await requirePermission("families.manage");
  const parsed = studentSchema.safeParse({
    familyId: formData.get("familyId"),
    name: formData.get("name"),
    groupId: formData.get("groupId"),
  });
  if (!parsed.success) {
    return { success: false, message: "Completá el nombre del alumno y seleccioná una familia y un grupo." };
  }
  const { familyId, name, groupId } = parsed.data;

  try {
    const family = await prisma.family.findUnique({ where: { id: familyId }, select: { id: true } });
    if (!family) return { success: false, message: "No encontramos la familia." };
    const group = await prisma.studentGroup.findFirst({ where: { id: groupId, isActive: true }, select: { id: true } });
    if (!group) return { success: false, message: "El grupo seleccionado no está disponible." };

    // This is a minimal administrative draft, not formal registration.
    await prisma.student.create({
      data: { firstName: name, lastName: "", birthDate: null, familyId, groupId, recordStatus: "DRAFT" },
    });
  } catch (error) {
    console.error("family_student_creation_failed", error);
    return { success: false, message: "No pudimos crear el alumno. Intentá nuevamente." };
  }

  revalidatePath(`/dashboard/families/${familyId}`);
  revalidatePath("/dashboard/families");
  revalidatePath("/dashboard/students");
  revalidatePath("/family-dashboard");
  revalidatePath("/family-dashboard/registro-alumno");
  revalidatePath("/family-dashboard/expediente");
  return { success: true, message: "Alumno creado correctamente." };
}
