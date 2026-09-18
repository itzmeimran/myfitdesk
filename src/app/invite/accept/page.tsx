import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { AcceptInviteForm } from "./AcceptInviteForm";
import { SubmitButton } from "@/components/SubmitButton";
import { SignOutIcon } from "@/core/ui/icons";

function ExpiredInviteNotice() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="font-display text-lg">This invite link has expired</span>
      <p className="max-w-sm text-[13px] leading-relaxed text-mute">
        This invitation link is no longer valid — it may have already been used, or it&apos;s expired.
        Ask whoever invited you to send a new invitation, or sign in if you already have an
        account.
      </p>
      <Link
        href="/login"
        className="mt-1 border-[1.5px] border-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.98]"
      >
        Go to sign in
      </Link>
    </div>
  );
}

export default async function AcceptInvitePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // No session means the invite link's token wasn't (or couldn't be)
    // redeemed by /auth/confirm — most commonly because it already expired
    // or was already used. Explain that instead of silently bouncing to a
    // bare login page with no context.
    return <ExpiredInviteNotice />;
  }

  const { data: existingMembership } = await supabase
    .from("staff_memberships")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (existingMembership) {
    redirect("/dashboard");
  }

  const { data: invitation } = await supabase
    .from("staff_invitations")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!invitation) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="font-display text-lg">No invitation found</span>
        <p className="max-w-sm text-[13px] leading-relaxed text-mute">
          We couldn&apos;t find a pending invitation for {user.email}. Ask your gym owner to send
          one, or sign in with a different account.
        </p>
        <form action={signOut}>
          <SubmitButton
            icon={SignOutIcon}
            pendingLabel="Signing out…"
            className="mt-1 border-[1.5px] border-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.98]"
          >
            Sign out
          </SubmitButton>
        </form>
      </div>
    );
  }

  // Mark this invitation "email verified" for the platform-admin-driven
  // owner-onboarding flow (supabase/migrations/1012_gym_owner_onboarding.sql
  // in the admin_myfitdesk repo — this table is shared across both apps'
  // Supabase project). Landing on this page at all already proves the
  // emailed link's token redeemed successfully via /auth/confirm, so this is
  // a no-op for a staff/trainer invite (never read by anything) and a real
  // status transition for an owner invite created by the platform admin.
  // Best-effort: an unmigrated deployment or an already-verified row is a
  // silent no-op, never a reason to fail this page.
  await supabase.rpc("mark_invitation_viewed", { p_invitation_id: invitation.id });

  return (
    <AcceptInviteForm
      organizationName={invitation.organization_name_snapshot}
      role={invitation.role}
    />
  );
}
