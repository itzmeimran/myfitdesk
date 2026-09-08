import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { SetInitialPasswordForm } from "@/features/onboarding/components/SetInitialPasswordForm";
import { SubmitButton } from "@/components/SubmitButton";
import { SignOutIcon } from "@/core/ui/icons";

// Deliberately does its own lightweight auth check via supabase.auth.getUser()
// rather than getSessionContext() — that helper redirects here whenever
// must_change_password is true, so calling it from this page would loop.
export default async function SetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Filtered to this user (same reasoning as audit M-17). Unfiltered, an
  // owner — who can still read every row in their org — could be handed a
  // staff member's row and bounced here to "set your password" over
  // somebody else's must_change_password flag.
  const { data: membership } = await supabase
    .from("staff_memberships")
    .select("must_change_password")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  if (!membership?.must_change_password) {
    redirect("/dashboard");
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em]">
            Set your password
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            You&apos;re signing in with a temporary password. Set your own to finish.
          </p>
        </div>

        <SetInitialPasswordForm />

        <div className="px-6 pb-6">
          <form action={signOut}>
            <SubmitButton
              icon={SignOutIcon}
              pendingLabel="Signing out…"
              className="text-[11px] font-medium text-mute transition-colors hover:text-ink"
            >
              Sign out
            </SubmitButton>
          </form>
        </div>
      </div>
    </div>
  );
}
