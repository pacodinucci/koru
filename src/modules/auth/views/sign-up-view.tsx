import Link from "next/link";
import { cookies } from "next/headers";

import { AuthSplitShell } from "@/modules/auth/components/auth-split-shell";
import { SignupForms } from "@/modules/auth/components/signup-forms";
import { GOOGLE_INVITATION_COOKIE } from "@/modules/auth/lib/google-invitation-flow";
import { prisma } from "@/lib/prisma";
import { hashInvitationToken } from "@/modules/users/server/user-invitation-token";
import { requireSignupUserInvitationByEmail } from "@/modules/users/server/users.repository";

type SignUpViewProps = {
  searchParams: Promise<{ token?: string; error?: string }>;
};

export async function SignUpView({ searchParams }: SignUpViewProps) {
  const params = await searchParams;
  const invitationToken = params.token ?? (await cookies()).get(GOOGLE_INVITATION_COOKIE)?.value ?? "";
  const invitation = invitationToken ? await prisma.userInvitation.findFirst({
    where: { tokenHash: hashInvitationToken(invitationToken) }, select: { email: true },
  }) : null;
  const validInvitation = invitation ? await requireSignupUserInvitationByEmail(invitation.email, invitationToken).catch(() => null) : null;
  const existingAccount = validInvitation ? Boolean(await prisma.user.findUnique({
    where: { email: validInvitation.email }, select: { id: true },
  })) : false;

  return (
    <AuthSplitShell
      title="Crea tu usuario"
      description="Completa tus datos para acceder al espacio privado de Koru."
      footer={<>¿Ya tienes cuenta? <Link className="font-semibold text-[var(--complement-900)] underline underline-offset-4" href="/sign-in">Iniciar sesión</Link></>}
    >
      {params.error ? <div role="alert" className="mb-6 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">{params.error}</div> : null}
      <SignupForms invitationToken={invitationToken} existingAccount={existingAccount} />
    </AuthSplitShell>
  );
}
