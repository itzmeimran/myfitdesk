import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { FinishSignupForm } from "@/features/onboarding/components/FinishSignupForm";
import { SubmitButton } from "@/components/SubmitButton";
import { SignOutIcon } from "@/core/ui/icons";
import { OnboardingProgress } from "@/components/onboarding/OnboardingProgress";

export default async function FinishSignupPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: existingMembership } = await supabase
    .from("staff_memberships")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (existingMembership) {
    redirect("/dashboard");
  }

  // If they were invited to an existing gym instead, send them there rather
  // than letting them accidentally spin up a second, unrelated org.
  const { data: invitation } = await supabase
    .from("staff_invitations")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (invitation) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="font-display text-lg">You have an invitation</span>
        <p className="max-w-sm text-[13px] leading-relaxed text-mute">
          {invitation.email} has been invited to join {invitation.organization_name_snapshot}.
        </p>
        <Link
          href="/invite/accept"
          className="mt-1 border-[1.5px] border-ink bg-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98]"
        >
          Accept invitation
        </Link>
      </div>
    );
  }

  const pendingGymName =
    typeof user.user_metadata?.pending_gym_name === "string"
      ? user.user_metadata.pending_gym_name
      : "";
  const pendingFirstName =
    typeof user.user_metadata?.pending_first_name === "string"
      ? user.user_metadata.pending_first_name
      : "";
  const pendingLastName =
    typeof user.user_metadata?.pending_last_name === "string"
      ? user.user_metadata.pending_last_name
      : "";
  const pendingPhone =
    typeof user.user_metadata?.pending_owner_phone === "string"
      ? user.user_metadata.pending_owner_phone
      : "";

  return (
    <div className="flex min-h-[100dvh] flex-col items-center px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex w-full max-w-sm flex-col gap-5 sm:max-w-[460px]">
        <OnboardingProgress current={2} />

        <div className="flex w-full flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
          <div className="flex flex-col gap-3 bg-ink px-6 py-7 text-paper sm:px-7">
            <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em]">Almost there.</h1>
            <p className="max-w-[300px] text-[12.5px] leading-relaxed text-mute3">
              Tell us a little about your gym so we can finish your setup.
            </p>
          </div>

          <FinishSignupForm
            defaultGymName={pendingGymName}
            defaultFirstName={pendingFirstName}
            defaultLastName={pendingLastName}
            defaultPhone={pendingPhone}
          />

          <div className="px-6 pb-6 sm:px-7">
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
    </div>
  );
}
