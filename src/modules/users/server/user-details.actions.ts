"use server";

import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/modules/auth/server/auth-guards";

export async function getUserDetailsAction(userId: string) {
  await requirePermission("users.view");
  const id = z.string().trim().min(1).max(256).parse(userId);
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      image: true,
      role: true,
      createdAt: true,
      accessRole: { select: { name: true } },
      family: { select: { name: true } },
    },
  });
  return user ? { ...user, createdAt: user.createdAt.toISOString() } : null;
}
