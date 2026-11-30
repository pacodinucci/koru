export const MOBILE_PHONE_ERROR = "Ingresá un teléfono móvil con código de país, por ejemplo +52 55 1234 5678.";
export const MOBILE_PHONE_HELP = "Ingresá tu número de teléfono móvil con código de país. Se utilizará para una futura conexión con WhatsApp.";

export function normalizeMobilePhone(value: unknown): string {
  if (typeof value !== "string" || value.length > 80 || !/^\+[0-9 ()-]+$/.test(value.trim())) {
    throw new Error(MOBILE_PHONE_ERROR);
  }
  const phone = value.trim().replace(/[ ()-]/g, "");
  if (!/^\+[1-9][0-9]{1,14}$/.test(phone)) throw new Error(MOBILE_PHONE_ERROR);
  return phone;
}
