import { z } from "zod";

const requiredText = (message: string) => z.string().trim().min(2, message);
const optionalText = z.string().trim().optional().default("");

export const familyStudentIdentitySchema = z.object({
  studentId: z.string().optional(),
  firstName: requiredText("Ingresá el nombre."),
  lastName: requiredText("Ingresá el apellido."),
  documentType: z.string().trim().min(2, "Seleccioná el tipo de documento.").optional().default("CURP"),
  documentNumber: z.string().trim().max(40).optional().default(""),
  birthDate: z.string().min(1, "Ingresá la fecha de nacimiento."),
  groupId: z.string().min(1, "Seleccioná un grupo."),
});

export const familyStudentPersonalEditSchema = z.object({
  studentId: z.string().min(1),
  documentType: z.string().trim().max(40),
  documentNumber: z.string().trim().max(40),
  birthDate: z.string().min(1),
  groupId: z.string().min(1),
  primaryGuardianName: z.string().trim().max(120),
});

export const familyStudentAddressSchema = z.object({
  studentId: z.string().min(1),
  streetAndNumber: requiredText("Ingresá la calle y el número."),
  neighborhood: requiredText("Ingresá el barrio o localidad."),
  cityAndState: requiredText("Ingresá la ciudad y provincia."),
  postalCode: z.string().trim().min(3, "Ingresá el código postal."),
});

export const familyStudentMedicalSchema = z.object({
  studentId: z.string().min(1),
  bloodType: optionalText,
  knownAllergies: optionalText,
  medicalConditions: optionalText,
  regularMedications: optionalText,
  hasHealthInsurance: z.boolean(),
  insuranceProviderAndPolicy: optionalText,
}).superRefine((value, context) => {
  if (value.hasHealthInsurance && !value.insuranceProviderAndPolicy) {
    context.addIssue({
      code: "custom",
      path: ["insuranceProviderAndPolicy"],
      message: "Ingresá la institución y el número de afiliación.",
    });
  }
});

export const familyStudentCompletionSchema = z.object({
  studentId: z.string().min(1),
});

export type FamilyStudentIdentityInput = z.infer<typeof familyStudentIdentitySchema>;
export type FamilyStudentPersonalEditInput = z.infer<typeof familyStudentPersonalEditSchema>;
export type FamilyStudentAddressInput = z.infer<typeof familyStudentAddressSchema>;
export type FamilyStudentMedicalInput = z.infer<typeof familyStudentMedicalSchema>;
export type FamilyStudentCompletionInput = z.infer<typeof familyStudentCompletionSchema>;
export const familyStudentResponsibleSchema = z.object({
  studentId: z.string().optional().default(""),
  fullName: requiredText("Ingresá el nombre del responsable."),
  relationship: requiredText("Ingresá el parentesco o vínculo."),
  phone: z.string().trim().min(6, "Ingresá un teléfono válido.").max(30),
  canPickup: z.boolean(),
  emergencyContact: z.boolean(),
});

export type FamilyStudentResponsibleInput = z.infer<typeof familyStudentResponsibleSchema>;

export const familyResponsibleUpdateSchema = z.object({
  id: z.string().min(1),
  fullName: requiredText("Ingresá el nombre del responsable."),
  relationship: requiredText("Ingresá el rol del responsable."),
  phone: z.string().trim().min(6, "Ingresá un teléfono válido.").max(30),
  canPickup: z.boolean(),
  emergencyContact: z.boolean(),
});
export type FamilyResponsibleUpdateInput = z.infer<typeof familyResponsibleUpdateSchema>;

export const familyResponsibleDeleteSchema = z.object({
  source: z.enum(["guardian", "responsible"]),
  ids: z.array(z.string().min(1)).min(1).max(100),
}).superRefine((value, context) => {
  if (new Set(value.ids).size !== value.ids.length) {
    context.addIssue({ code: "custom", path: ["ids"], message: "Los responsables deben ser únicos." });
  }
});
export type FamilyResponsibleDeleteInput = z.infer<typeof familyResponsibleDeleteSchema>;
