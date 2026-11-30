import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { normalizeMobilePhone } from "./mobile-phone";

export const GOOGLE_PHONE_COOKIE = "koru_google_signup_phone";
export const GOOGLE_PHONE_MAX_AGE_SECONDS = 10 * 60;

function invitationDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("google-signup-phone:" + payload).digest();
}

export function createGooglePhoneProof(token: string, phone: string, secret: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({
    phone: normalizeMobilePhone(phone),
    invitation: invitationDigest(token),
    expiresAt: now + GOOGLE_PHONE_MAX_AGE_SECONDS * 1000,
  })).toString("base64url");
  return payload + "." + signature(payload, secret).toString("base64url");
}

export function readGooglePhoneProof(proof: string | null, token: string, secret: string, now = Date.now()) {
  if (!proof || proof.length > 1024) throw new Error("google_signup_phone_required");
  const parts = proof.split(".");
  if (parts.length !== 2) throw new Error("google_signup_phone_required");
  const [payload, encodedSignature] = parts;
  const expected = signature(payload, secret);
  const actual = Buffer.from(encodedSignature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("google_signup_phone_required");
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (data.invitation !== invitationDigest(token) || typeof data.expiresAt !== "number" || data.expiresAt <= now) throw new Error("google_signup_phone_required");
  return normalizeMobilePhone(data.phone);
}

export function getGooglePhoneProof(cookieHeader: string | null) {
  return cookieHeader?.split(";").map((part) => part.trim()).find((part) => part.startsWith(GOOGLE_PHONE_COOKIE + "="))?.slice(GOOGLE_PHONE_COOKIE.length + 1) ?? null;
}
