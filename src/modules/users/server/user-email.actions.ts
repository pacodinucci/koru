"use server";

import { EmailMessageType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { createElement } from "react";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { requirePermission } from "@/modules/auth/server/auth-guards";
import { sendMail } from "@/modules/mailing/server/mailing.service";
import { ManualUserEmail } from "@/modules/mailing/templates/manual-user-email";

const emailSchema = z.object({
  userIds: z.array(z.string().trim().min(1).max(256)).min(1).max(50),
  subject: z.string().trim().min(1).max(200).refine((value) => !/[\r\n]/.test(value)),
  message: z.string().trim().min(1).max(10000),
  buttonTarget: z.enum(["none", "profile", "home"]),
  buttonLabel: z.string().trim().max(80),
}).refine((data) => data.buttonTarget === "none" || data.buttonLabel.length > 0);

export type UserEmailResult = {
  status: "success" | "partial" | "error";
  message: string;
  sentIds: string[];
  failedIds: string[];
};

export async function sendUserEmailAction(formData: FormData): Promise<UserEmailResult> {
  await requirePermission("users.view");
  const actor = await requirePermission("mailing.send");
  const parsed = emailSchema.safeParse({
    userIds: formData.getAll("userIds"),
    subject: formData.get("subject"),
    message: formData.get("message"),
    buttonTarget: formData.get("buttonTarget") ?? "none",
    buttonLabel: formData.get("buttonLabel") ?? "",
  });
  if (!parsed.success) {
    return { status: "error", message: "Revisá los destinatarios (1 a 50 por lote), el asunto (hasta 200 caracteres), el mensaje (hasta 10.000) y el botón opcional (destino válido y texto de 1 a 80 caracteres).", sentIds: [], failedIds: [] };
  }
  let button: { label: string; href: string } | undefined;
  if (parsed.data.buttonTarget !== "none") {
    const base = new URL(env.APP_URL || env.BETTER_AUTH_URL);
    if (!["https:", "http:"].includes(base.protocol)) {
      return { status: "error", message: "La URL pública de Koru no está configurada correctamente.", sentIds: [], failedIds: [] };
    }
    button = { label: parsed.data.buttonLabel, href: new URL(parsed.data.buttonTarget === "profile" ? "/mis-datos" : "/", base.origin).toString() };
  }
  const ids = [...new Set(parsed.data.userIds)];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true },
  });
  if (users.length !== ids.length || users.some((user) => !z.email().safeParse(user.email).success)) {
    return { status: "error", message: "Algunos destinatarios ya no están disponibles o no tienen un email válido. Actualizá la página y revisá la selección.", sentIds: [], failedIds: [] };
  }

  const sentIds: string[] = [];
  const failedIds: string[] = [];
  // Individual deliveries keep recipient addresses private and isolate failures.
  for (const user of users) {
    try {
      const result = await sendMail({
        type: EmailMessageType.MANUAL,
        to: [{ email: user.email, name: user.name || undefined }],
        subject: parsed.data.subject,
        react: createElement(ManualUserEmail, { message: parsed.data.message, button }),
        payload: { actorId: actor.id, userId: user.id },
      });
      if (result.status === "sent") sentIds.push(user.id);
      else failedIds.push(user.id);
    } catch {
      failedIds.push(user.id);
    }
  }
  revalidatePath("/dashboard/mailing");
  return {
    status: failedIds.length ? (sentIds.length ? "partial" : "error") : "success",
    message: failedIds.length
      ? `${sentIds.length} aceptados por el proveedor; ${failedIds.length} no se pudieron enviar. Revisá el historial de emails antes de reintentar.`
      : `${sentIds.length} emails aceptados por el proveedor. Esto no confirma la entrega en la bandeja de entrada.`,
    sentIds,
    failedIds,
  };
}
