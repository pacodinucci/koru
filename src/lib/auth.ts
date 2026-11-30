import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";

import {
  assertGoogleInvitationCanCreateUser,
  getGoogleInvitationToken,
} from "@/modules/auth/lib/google-invitation-flow";
import { normalizeMobilePhone, MOBILE_PHONE_ERROR } from "@/modules/auth/lib/mobile-phone";
import { getGooglePhoneProof, readGooglePhoneProof } from "@/modules/auth/lib/google-phone-proof";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import {
  normalizeInvitationEmail,
  reconcileUserInvitationAfterSignup,
  requireSignupUserInvitationByEmail,
} from "@/modules/users/server/users.repository";

const googleCredentials = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
  ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, accessType: "offline" as const, prompt: "select_account consent" as const, disableImplicitSignUp: true } }
  : undefined;

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  socialProviders: googleCredentials,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: { enabled: true },
  user: { additionalFields: { phone: { type: "string", required: false, returned: false } } },
  account: { encryptOAuthTokens: true, accountLinking: { enabled: true, trustedProviders: ["google"] } },
  databaseHooks: {
    user: {
      create: {
        before: async (user, context) => {
          if (typeof user.email !== "string") return false;
          try {
            if (context?.path === "/sign-up/email") {
              const token = context.body?.invitationToken;
              if (typeof token !== "string") return false;
              await requireSignupUserInvitationByEmail(normalizeInvitationEmail(user.email), token);
              return { data: { phone: normalizeMobilePhone(user.phone) } };
            }
            const cookieHeader = context?.headers?.get("cookie") ?? null;
            const token = getGoogleInvitationToken(cookieHeader);
            if (!token) return false;
            const invitation = await requireSignupUserInvitationByEmail(normalizeInvitationEmail(user.email), token);
            const phone = readGooglePhoneProof(getGooglePhoneProof(cookieHeader), token, env.BETTER_AUTH_SECRET);
            return { data: { ...assertGoogleInvitationCanCreateUser(user.email, invitation), phone } };
          } catch {
            return false;
          }
        },
        after: async (user, context) => {
          if (context?.path === "/sign-up/email") return;
          const token = getGoogleInvitationToken(context?.headers?.get("cookie") ?? null);
          if (!token) return;
          if (typeof user.email !== "string") throw new Error("google_invitation_not_authorized");
          await reconcileUserInvitationAfterSignup(user.email, token);
        },
      },
    },
  },  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/update-user" && ctx.body && Object.hasOwn(ctx.body, "phone")) {
        throw APIError.from("BAD_REQUEST", { code: "MOBILE_PHONE_NOT_EDITABLE", message: "El teléfono móvil no se puede modificar desde este formulario." });
      }
      if (ctx.path !== "/sign-up/email") return;
      try {
        ctx.body.phone = normalizeMobilePhone(ctx.body?.phone);
      } catch {
        throw APIError.from("BAD_REQUEST", { code: "INVALID_MOBILE_PHONE", message: MOBILE_PHONE_ERROR });
      }
      const email = ctx.body?.email;
      const token = ctx.body?.invitationToken;
      if (typeof email !== "string" || typeof token !== "string") {
        throw APIError.from("BAD_REQUEST", { code: "INVALID_EMAIL", message: "Invalid email" });
      }
      try {
        await requireSignupUserInvitationByEmail(normalizeInvitationEmail(email), token);
      } catch {
        throw APIError.from("FORBIDDEN", { code: "SIGN_UP_INVITATION_REQUIRED", message: "Email is not authorized to sign up" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") return;
      const email = ctx.context.newSession?.user.email ?? ctx.body?.email;
      const token = ctx.body?.invitationToken;
      if (typeof email !== "string" || typeof token !== "string") return;
      await reconcileUserInvitationAfterSignup(email, token);
    }),
  },
  plugins: [nextCookies()],
});
