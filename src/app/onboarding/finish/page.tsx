import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { FinishSignupForm } from "@/features/onboarding/components/FinishSignupForm";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmIcon, SignOutIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { OnboardingShell, OnboardingHeading } from "@/components/onboarding/OnboardingShell";

export default async function FinishSignupPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Neither lookup depends on the other. Starting them together removes one
  // database round trip from the new-owner path while RLS keeps both scoped
  // to the signed-in user exactly as before.
  const [membershipResult, invitationResult] = await Promise.all([
    supabase.from("staff_memberships").select("id").limit(1).maybeSingle(),
    supabase
      .from("staff_invitations")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const existingMembership = membershipResult.data;

  if (existingMembership) {
    redirect("/dashboard");
  }

  // If they were invited to an existing gym instead, send them there rather
  // than letting them accidentally spin up a second, unrelated org.
  const invitation = invitationResult.data;

  if (invitation) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="font-display text-lg">You have an invitation</span>
        <p className="max-w-sm text-[13px] leading-relaxed text-mute">
          {invitation.email} has been invited to join {invitation.organization_name_snapshot}.
        </p>
        <Button variant="primary" icon={ConfirmIcon} href="/invite/accept" className="mt-1">
          Accept invitation
        </Button>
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
    <OnboardingShell current={2}>
      <div className="flex flex-col gap-5">
        <OnboardingHeading title="About your gym">This is what members will see.</OnboardingHeading>

        <FinishSignupForm
          defaultGymName={pendingGymName}
          defaultFirstName={pendingFirstName}
          defaultLastName={pendingLastName}
          defaultPhone={pendingPhone}
        />

        <form action={signOut}>
          <SubmitButton variant="text" size="sm" icon={SignOutIcon} pendingLabel="Signing out…">
            Sign out
          </SubmitButton>
        </form>
      </div>
    </OnboardingShell>
  );
}
