# Mobile phone on user accounts

Status: Implemented with passing targeted automated checks and an independent static correction recheck. Browser/real Google OAuth acceptance and independent executable verification remain unverified. No production migration or deployment performed.
Scope: Add a personal mobile phone to `User`, required for new accounts and initially empty for existing accounts. WhatsApp integration is not included.

## 1. Goal

Store a user's personal mobile phone independently of whether the person is a parent, teacher or staff member. Require it when creating new users, while preserving existing accounts without a phone. The number is intended for an eventual WhatsApp connection, not a connection implemented in this increment.

## 2. Confirmed requirements

- S1. “tenemos que agregar el campo telefono” — add a phone field to the user account model.
- S2. “que en principio vendra vacio” — existing accounts start with no value. This does not exempt new users from S4.
- S3. “por ahora eso” — keep this increment focused on mobile-phone storage and the creation-time requirement; no wider admissions workflow or messaging integration.
- S4. “los usuarios nuevos deben requerir el telefono.” — require a mobile phone on every supported path that creates a new user account, with server-side enforcement.
- S5. “hay que aclarar que es un telefono movil porque es para la eventual conexion con whatsapp” — identify the requested number as a mobile phone in user-facing labels/help and document its intended future WhatsApp use. Do not claim WhatsApp connectivity or verification.
- S6. “tenemos tambien que agregar los campos en los formularios para crear usuarios. agregalo” — explicitly include a required mobile-phone input in every existing form that creates a user account, not just the schema and server validation.

## 3. Current baseline

Source of truth: `prisma/schema.prisma`.

| Model | Current phone storage | Meaning |
| --- | --- | --- |
| `User` | None | Authentication account; maps to database table `user`. |
| `Family` / `FamilyProfile` | None | Shared family information and addresses. |
| `AdmissionInquiry` | Required `phone` | Contact number submitted in the initial questionnaire. |
| `ContactMessage` | Optional `telefono` | Number supplied with a public contact message. |
| `TeacherProfile` | Optional `phone` | Number stored on a teacher profile. |
| `StudentGuardian` | Optional `phone` | Number stored on a student's guardian record. |
| `StudentResponsible` | Required `phone` | Number for an authorized responsible person or emergency contact. |

These existing fields are separate data. This increment must not reinterpret, replace or automatically synchronize them. A contact number elsewhere is not proof of an individual user's mobile number.

## 4. Data and creation contract

Add the following field to the existing Prisma `User` model:

```prisma
phone String?
```

| Property | Contract |
| --- | --- |
| Technical name | `phone`, consistent with existing English model-field names. |
| Meaning / owner | The individual account holder's mobile phone, not a shared family number. |
| Type | Nullable string; never numeric. |
| Existing accounts | The additive migration leaves `phone` as database `NULL`, with no empty-string default, placeholder or backfill. |
| New accounts | A mobile phone must be supplied and persisted when a new user is created. Database nullability is a legacy compatibility provision, not permission to omit it in new-account workflows. |
| Enforcement | Server-side validation at every supported user-creation boundary, plus required input in corresponding forms. Missing, null, empty or whitespace-only values must be rejected without creating a user or partial related records. |
| Constraints | No uniqueness constraint or new index. A phone is not a new account identifier. |
| Roles | The creation-time requirement applies to every user role. |

Required user-facing label: **Teléfono móvil**. Proposed help text: **Ingresá tu número de teléfono móvil. Se utilizará para una futura conexión con WhatsApp.**

The field does not establish mobile-line ownership, WhatsApp availability, verification, messaging consent or permission to send messages. It must not become an authentication identifier, account-recovery factor or permission signal.

### User-creation forms (S4–S6)

- Add a visible, required **Teléfono móvil** field to every existing user-creation form, regardless of the role being created. Include invitation acceptance when that is where the new account is created.
- Use a labeled telephone input (`type="tel"`, `autoComplete="tel"`) with the mobile-phone help text above and an accessible validation error associated with the field.
- Include the entered value in the creation payload and persist it in `User.phone`; a UI-only input or a value saved solely on a teacher/guardian profile does not satisfy this requirement.
- Prevent successful submission with an empty mobile phone and preserve entered form values on validation failure. Server-side validation remains mandatory even if browser validation is bypassed.
- This requirement applies to creation forms, not existing-user login or profile-editing forms. Do not add a second input if a creation form already collects the account holder's mobile number; adapt and connect the existing input instead.

### Creation paths and existing-account compatibility

- Inventory actual user-creation paths before implementation: direct creation, invitation acceptance, imports and any enabled self-registration or provider-based creation. Apply the same requirement wherever a new `User` is persisted; no silent bypass for an enabled path.
- If an invitation creates no user until acceptance, collect and validate the mobile phone no later than acceptance. A pending invitation is not itself a user account.
- Accepting an invitation for an already existing user must not be treated as creating a new account solely to impose this requirement.
- Existing users with `phone: null` retain sign-in, invitation linking and ordinary account use. No forced profile-completion gate is included.
- Do not guess a mobile phone from an admission contact, teacher profile, guardian record or another family member.

## 5. Migration and compatibility

The future implementation must:

1. Add the nullable column to the existing `user` table through a new additive Prisma migration.
2. Preserve existing identifiers, email addresses, roles, family links and related records.
3. Perform no backfill or synchronization from other phone fields.
4. Add the necessary creation-form and server payload handling to collect and persist the required mobile phone without changing existing users' login requirements.
5. Regenerate Prisma Client and check compilation against the updated model.
6. Avoid exposing phone in unrelated responses, sessions or public lists. Creation payload changes must remain confined to authorized account-creation workflows.

Production migration execution, deployment and publishing require separate authorization. No destructive reset or real-user data rewrite is included.

## 6. Explicit exclusions and remaining design details

Excluded:

- A phone field on `Family` or `FamilyProfile`.
- Automatic synchronization or copying of other phone values.
- Editing existing users' mobile numbers or forcing existing users to provide one.
- Email campaigns, completion reminders or existing-account onboarding gates.
- WhatsApp/SMS integration, verification, messaging or consent collection.
- Hybrid-role changes, trial-week billing, candidate-flow redesign or payment validation.

Confirmed input policy: require international format with an explicit `+` country code. Accept common display separators (spaces, hyphens and parentheses) and normalize them away before persistence; for example, `+52 55 1234 5678` becomes `+525512345678`. The canonical value must match `^\\+[1-9][0-9]{1,14}$` (international E.164 syntax, maximum 15 digits). Reject letters, extensions, missing `+`, missing digits and unsupported punctuation; do not silently infer a country code. This is syntax validation, not proof that the country code is assigned, the line is mobile, the user owns it or the number is available on WhatsApp. No country restriction or phone-verification integration is included.

### Implemented creation-path inventory

- Better Auth's Prisma adapter is the production writer of `User`. Email/password signup and invitation-authorized Google signup converge on its user-create database hook.
- `signUpAction` collects the mobile on email account creation. Its existing-account sign-in/invitation-linking branch runs without requiring phone.
- `signUpGoogleAction` collects the mobile before OAuth and puts a signed, ten-minute proof in an HttpOnly, SameSite=Lax cookie (Secure in production), bound to the invitation token. The create hook revalidates the invitation and proof; the final auth redirect clears the temporary cookie. No phone is placed in the OAuth URL.
- `SignupForms` provides the required mobile inputs for both signup methods, uses controlled values to retain input after validation failure, and hides the requirement when the valid invitation belongs to an existing account.
- Dashboard user forms, family creation and teacher/family imports create invitations, not accounts. They do not collect the mobile prematurely; the requirement is enforced at acceptance when the account is created.
- `User.phone` is registered as a non-returned Better Auth additional field so unrelated auth/session responses do not expose it. Generic user-profile updates containing `phone` are explicitly rejected before persistence with HTTP 400, code `MOBILE_PHONE_NOT_EDITABLE`, and message **El teléfono móvil no se puede modificar desde este formulario.** A mixed request (for example, name plus phone) changes neither field and must not report success. Requests updating only previously supported fields, such as name, retain their existing behavior.

The normalizer bounds raw input to 80 characters, removes spaces, hyphens and parentheses, and enforces the canonical syntax above. Missing/invalid mobile error: **Ingresá un teléfono móvil con código de país, por ejemplo +52 55 1234 5678.** Email signup HTTP rejection uses status 400 and code `INVALID_MOBILE_PHONE` before persistence. Other existing invitation/authentication failures remain separate.

## 7. Acceptance criteria

| Check | Expected result |
| --- | --- |
| A1 — Schema (S1–S2) | Prisma `User` declares `phone String?`; the generated model includes the nullable field. |
| A2 — Existing users (S2) | In an isolated database, migrate a pre-existing user: `phone` reads as `null`, while its original account fields and family link remain unchanged. |
| A3 — New users, missing mobile (S4) | Every supported new-user creation boundary rejects omitted, null, empty and whitespace-only phone values with its documented validation response. No user, partial related records or delivery jobs are created by the rejected attempt. |
| A4 — New users, supplied mobile (S4–S5) | Creating a user with a mobile phone accepted by the defined validation policy succeeds and persists the expected string; identifiers and normal role/family associations remain correct. |
| A5 — Existing account behavior (S2) | Existing users without a phone can still sign in, link invitations and use their accounts without a new completion gate. |
| A6 — Mobile wording (S5–S6) | Every user-creation form labels the field “Teléfono móvil”, marks it required and explains future WhatsApp use without claiming current integration or verification. |
| A8 — Creation-form wiring (S4–S6) | Each creation form sends its entered mobile phone through the real creation boundary and persists it in `User.phone`. Empty input prevents successful submission, validation errors are accessible and entered values remain available for correction. Existing sign-in forms remain unchanged. |
| A7 — Scope preservation (S3) | No changes to family phone storage, other stored phone values, role rules, messaging behavior or unrelated public/session contracts. A generic profile update containing phone receives the documented 400/code/message and persists no requested fields; an ordinary name-only update still succeeds. |

## 8. Verification plan

During implementation, observe focused failing checks for the new storage field and creation-time requirement before changing behavior. Then validate the Prisma schema, regenerate the client, run focused checks and applicable creation/invitation/authentication regressions, and run the TypeScript check. Check the affected forms in a browser for required input and mobile-specific wording.

Migration checks must use a disposable database with a pre-migration fixture for A2. Rejection tests must inspect observable response and absence of partial effects through supported interfaces. Do not apply migrations to production or mutate real accounts to obtain evidence. If an isolated database, browser or authentication harness is unavailable, report the corresponding acceptance checks as unverified; compilation alone does not prove them.

This is a specification, not implementation evidence. No functional test pass is claimed.

## 9. Observed verification evidence

- Focused RED observed before implementation (missing field/helpers and creation-time requirement); after implementation, all 11 focused Node tests passed, including both forms' server-rendered required mobile inputs and legacy form exemption.
- Independent inspection identified a Better Auth update-hook cancellation that could return success while suppressing other fields. A regression test first failed with “Missing expected rejection”; the correction rejects unsupported phone updates in middleware with HTTP 400 instead. All 11 focused tests passed after that correction.
- Disposable local PostgreSQL cluster plus real Better Auth HTTP handler: migration leaves a pre-existing user with `phone: null` and preserves its family link; invalid signup returns exact 400/code/message with unchanged user/account/session/family/delivery-job counts; valid signup stores the normalized number without returning it publicly; a legacy account still signs in and receives its session without a phone.
- Baseline/candidate HTTP regression: baseline mixed name/phone update returns 200 and updates the name; corrected candidate returns 400 / `MOBILE_PHONE_NOT_EDITABLE`, leaving both fields unchanged for string, null and empty phone input. A name-only update still returns 200 and persists the name.
- Prisma schema validation, Prisma Client generation, TypeScript and targeted ESLint passed. TypeScript and ESLint for corrected files passed again after the update rejection fix. Domain suite passed 113/113. `git diff --check` passed.
- Two failures in `google-avatar.test.mjs` were reproduced using baseline HEAD source: missing `withSuperAdminPermissions` test mock and unexpected Contacts provider import. They are not fixed by this change.
- Whole-repository `check-encoding` timed out after 30 seconds and was not retried. A separate fatal UTF-8 decoding check passed for changed mobile source and tests.
- Independent verification inspected source and installed Better Auth semantics and found the silent-update defect described above. Its blocker-limited recheck confirmed B1 resolved after correction, with no further correction cycle required. Executable probes were unavailable because its required system-temp staging conflicted with the project-only authorization. Parent execution evidence above is not represented as independently executed.
- Browser interaction and a real Google OAuth round trip remain unverified. Server rendering, mocked Google creation/proof checks and the real email HTTP flow do not establish those results. Native review was unavailable/unassessable; no approval is claimed.
- All database tests used a newly created disposable local cluster, which was stopped and removed. No project/production database migration, deployment, publishing or commit was performed.

## Log

- L1 — Original request: “bueno, vamos a desarrollar la spec completa que comprenda todo este cambio. tenemos que agregar el campo telefono que en principio vendra vacio. por ahora eso”
- L2 — Requirement correction: “los usuarios nuevos deben requerir el telefono. hay que aclarar que es un telefono movil porque es para la eventual conexion con whatsapp”
- L2 supersedes the original assumption that new users could omit the phone. Only existing users are exempt from the creation-time requirement.
- L3 — Form scope clarification: “tenemos tambien que agregar los campos en los formularios para crear usuarios. agregalo”
- L4 — Implementation authorization: “implementalo”.
- L5 — Input policy selected by the user: “Internacional con código de país (recomendado)” — “Ejemplo: +52 55 1234 5678. Se guarda como +525512345678, sin espacios ni separadores.”
