"use server";

import { InvitationStatus } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { legacyRolePermissions } from "@/modules/auth/permissions/permission-catalog";
import { GOOGLE_INVITATION_COOKIE, GOOGLE_INVITATION_COOKIE_MAX_AGE_SECONDS } from "@/modules/auth/lib/google-invitation-flow";
import { MOBILE_PHONE_ERROR, normalizeMobilePhone } from "@/modules/auth/lib/mobile-phone";
import { createGooglePhoneProof, GOOGLE_PHONE_COOKIE, GOOGLE_PHONE_MAX_AGE_SECONDS } from "@/modules/auth/lib/google-phone-proof";
import type { SignupState } from "@/modules/auth/lib/signup-state";
import { hashInvitationToken } from "@/modules/users/server/user-invitation-token";
import {
  requireSignupUserInvitationByEmail,
  normalizeInvitationEmail,
  reconcileUserInvitationAfterSignup,
} from "@/modules/users/server/users.repository";

const signInSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const signUpSchema = z
  .object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(8),
    confirmPassword: z.string().min(8),
    invitationToken: z.string().min(1),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Las contraseñas no coinciden.",
    path: ["confirmPassword"],
  });

function getSafeReturnTo(value: FormDataEntryValue | string | null | undefined) {
  if (typeof value !== "string") return undefined;
  if (!value.startsWith("/") || value.startsWith("//")) return undefined;
  return value;
}
function getErrorPath(basePath: string, message: string, returnTo?: string) {
  const params = new URLSearchParams({ error: message });
  if (returnTo === "/mis-datos") params.set("returnTo", returnTo);
  return `${basePath}?${params.toString()}`;
}

async function getPostAuthRedirect(email: string) {
  const normalizedEmail = normalizeInvitationEmail(email);
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      role: true,
      accessRoleId: true,
      accessRole: {
        select: {
          isActive: true,
          permissions: {
            where: { permission: { key: "dashboard.access" } },
            select: { permissionId: true },
          },
        },
      },
    },
  });

  const canAccessDashboard = user
    ? user.accessRole?.isActive
      ? user.accessRole.permissions.length > 0
      : user.accessRoleId
        ? false
        : legacyRolePermissions[user.role].includes("dashboard.access")
    : false;

  if (canAccessDashboard) return "/dashboard";

  return "/family-dashboard";
}

export async function signInAction(formData: FormData) {
  const returnTo = getSafeReturnTo(formData.get("returnTo"));
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    redirect(getErrorPath("/sign-in", "Datos de acceso invalidos.", returnTo));
  }

  try {
    await auth.api.signInEmail({
      headers: await headers(),
      body: parsed.data,
    });
  } catch {
    redirect(getErrorPath("/sign-in", "Email o password incorrectos.", returnTo));
  }

  redirect(returnTo ?? (await getPostAuthRedirect(parsed.data.email)));
}

export async function signInGoogleAction(formData: FormData) {
  const returnTo = getSafeReturnTo(formData.get("returnTo"));
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    redirect(getErrorPath("/sign-in", "Google no esta configurado.", returnTo));
  }

  const callback = new URL("/auth/redirect", env.BETTER_AUTH_URL);
  if (returnTo) callback.searchParams.set("returnTo", returnTo);
  const callbackURL = callback.toString();

  let result: { url?: string };

  try {
    result = await auth.api.signInSocial({
      headers: await headers(),
      body: {
        provider: "google",
        callbackURL,
        newUserCallbackURL: callbackURL,
        errorCallbackURL: returnTo === "/mis-datos"
          ? new URL("/sign-in?returnTo=%2Fmis-datos", env.BETTER_AUTH_URL).toString()
          : `${env.BETTER_AUTH_URL}/sign-in`,
      },
    });
  } catch {
    redirect(getErrorPath("/sign-in", "No pudimos iniciar sesion con Google.", returnTo));
  }

  if (!result.url) {
    redirect(getErrorPath("/sign-in", "No pudimos iniciar sesion con Google.", returnTo));
  }

  redirect(result.url);
}

export async function signUpGoogleAction(_previous: SignupState, formData: FormData): Promise<SignupState> {
  const token = formData.get("invitationToken");
  if (typeof token !== "string" || !token) return { error: "La invitación no es válida o venció." };
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return { error: "Google no está configurado." };

  const invitation = await prisma.userInvitation.findFirst({ where: { tokenHash: hashInvitationToken(token) }, select: { email: true } });
  if (!invitation || !(await requireSignupUserInvitationByEmail(invitation.email, token).catch(() => null))) return { error: "La invitación no es válida o venció." };
  if (await prisma.user.findUnique({ where: { email: normalizeInvitationEmail(invitation.email) }, select: { id: true } })) redirect(getErrorPath("/sign-in", "Esta invitacion ya tiene una cuenta. Inicia sesion con Google."));

  let phone: string;
  try { phone = normalizeMobilePhone(formData.get("phone")); }
  catch { return { error: MOBILE_PHONE_ERROR, fieldErrors: { phone: MOBILE_PHONE_ERROR } }; }

  const cookieStore = await cookies();
  const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: GOOGLE_INVITATION_COOKIE_MAX_AGE_SECONDS };
  cookieStore.set(GOOGLE_INVITATION_COOKIE, encodeURIComponent(token), options);
  cookieStore.set(GOOGLE_PHONE_COOKIE, createGooglePhoneProof(token, phone, env.BETTER_AUTH_SECRET), { ...options, maxAge: GOOGLE_PHONE_MAX_AGE_SECONDS });
  const callbackURL = new URL("/auth/redirect", env.BETTER_AUTH_URL).toString();
  let result: { url?: string };
  try {
    result = await auth.api.signInSocial({ headers: await headers(), body: { provider: "google", callbackURL, newUserCallbackURL: callbackURL, errorCallbackURL: new URL("/sign-up?error=google_cancelled", env.BETTER_AUTH_URL).toString(), requestSignUp: true, loginHint: invitation.email } });
  } catch {
    cookieStore.delete(GOOGLE_PHONE_COOKIE);
    return { error: "No pudimos iniciar el registro con Google." };
  }
  if (!result.url) {
    cookieStore.delete(GOOGLE_PHONE_COOKIE);
    return { error: "No pudimos iniciar el registro con Google." };
  }
  redirect(result.url);
}

export async function signUpAction(_previous: SignupState, formData: FormData): Promise<SignupState> {
  const parsed = signUpSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    invitationToken: formData.get("invitationToken"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues.some((issue) => issue.path.includes("confirmPassword")) ? "Las contraseñas no coinciden." : "Revisa los datos del formulario." };
  }

  const normalizedEmail = normalizeInvitationEmail(parsed.data.email);
  const invitation = await requireSignupUserInvitationByEmail(normalizedEmail, parsed.data.invitationToken).catch(() => null);
  if (!invitation) return { error: "Tu email no está autorizado para crear un usuario." };

  const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } });
  if (existingUser) {
    try {
      await auth.api.signInEmail({ headers: await headers(), body: { email: normalizedEmail, password: parsed.data.password } });
    } catch {
      redirect(getErrorPath("/sign-in", "Este email ya tiene una cuenta. Inicia sesion con su contraseña."));
    }
    if (invitation.status === InvitationStatus.PENDING) {
      try { await reconcileUserInvitationAfterSignup(normalizedEmail, parsed.data.invitationToken); }
      catch { return { error: "No pudimos completar el registro. Intenta de nuevo." }; }
    }
    redirect(await getPostAuthRedirect(normalizedEmail));
  }

  let phone: string;
  try { phone = normalizeMobilePhone(formData.get("phone")); }
  catch { return { error: MOBILE_PHONE_ERROR, fieldErrors: { phone: MOBILE_PHONE_ERROR } }; }

  try {
    await auth.api.signUpEmail({
      headers: await headers(),
      body: {
        name: parsed.data.name,
        email: normalizedEmail,
        password: parsed.data.password,
        phone,
        invitationToken: parsed.data.invitationToken,
      } as NonNullable<Parameters<typeof auth.api.signUpEmail>[0]>["body"],
    });
  } catch {
    return { error: "No pudimos crear el usuario. Intenta de nuevo." };
  }
  redirect(await getPostAuthRedirect(normalizedEmail));
}

export async function signOutAction() {
  await auth.api.signOut({
    headers: await headers(),
  });

  redirect("/sign-in");
}

