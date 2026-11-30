"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getActualAuthenticatedUser } from "@/modules/auth/server/auth-guards";
import { MOBILE_PHONE_ERROR, normalizeMobilePhone } from "@/modules/auth/lib/mobile-phone";

export async function updateMyPhoneAction(formData: FormData) {
  const user = await getActualAuthenticatedUser();
  if (!user) return { status: "error" as const, message: "Tu sesión venció. Iniciá sesión de nuevo para guardar tus datos." };
  let phone: string;
  try {
    phone = normalizeMobilePhone(formData.get("phone"));
  } catch {
    return { status: "error" as const, message: MOBILE_PHONE_ERROR };
  }
  try {
    await prisma.user.update({ where: { id: user.id }, data: { phone } });
  } catch {
    return { status: "error" as const, message: "No se pudo guardar el teléfono. Intentá nuevamente." };
  }
  revalidatePath("/mis-datos");
  return { status: "success" as const, message: "Tu teléfono se actualizó correctamente." };
}
