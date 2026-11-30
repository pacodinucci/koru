import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActualAuthenticatedUser } from "@/modules/auth/server/auth-guards";
import { SelfProfileForm } from "@/modules/users/components/self-profile-form";

export default async function MyDetailsPage() {
  const user = await getActualAuthenticatedUser();
  if (!user) redirect("/sign-in?returnTo=%2Fmis-datos");
  const account = await prisma.user.findUnique({
    where: { id: user.id },
    select: { name: true, email: true, phone: true },
  });
  if (!account) redirect("/sign-in?returnTo=%2Fmis-datos");
  return <main className="min-h-svh bg-slate-50 px-4 py-8 [font-family:var(--font-montserrat)]">
    <section className="mx-auto max-w-lg space-y-6 rounded-xl border bg-white p-5 sm:p-8">
      <div><h1 className="text-2xl font-semibold">Mis datos</h1><p className="mt-2 text-sm text-muted-foreground">Revisá tus datos personales y actualizá tu teléfono móvil.</p></div>
      <SelfProfileForm {...account} />
      <Link href="/" className="inline-block text-sm underline">Volver a Koru</Link>
    </section>
  </main>;
}
