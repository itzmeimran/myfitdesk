import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { ResetPasswordForm } from "@/features/auth/components/ResetPasswordForm";
import { BrandLockup } from "@/core/brand/BrandLockup";

// Only reachable with a session — /auth/confirm redeems the "recovery"
// token_hash from the emailed link (src/app/forgot-password/actions.ts)
// before redirecting here, which is what actually establishes the session
// this page checks for. Anyone landing here without one (an expired link,
// a stale bookmark, direct navigation) gets sent to request a fresh link
// rather than a dead form.
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/forgot-password");
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <BrandLockup />
          <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em]">Set a new password</h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Choose a new password for your MyFitDesk account.
          </p>
        </div>

        <ResetPasswordForm />
      </div>
    </div>
  );
}
