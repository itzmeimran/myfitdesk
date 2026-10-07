import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { cancelAccountDeletion } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { BackIcon, RestoreIcon, SignOutIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { getRecoveryMembership } from "./recovery-membership";

/**
 * Reached whenever getSessionContext() sees deletion_requested_at set
 * (own staff_memberships row, or the whole organization's) — deliberately
 * a plain `supabase.auth.getUser()` here, not getSessionContext() itself,
 * since that function is exactly what redirects here and would just loop.
 *
 * Before this pass, requestAccountDeletion signed the caller out
 * immediately, so this page could never render for an authenticated user
 * — there was no way to reach a "cancel this request" action at all,
 * only a dead end pointing at "contact support". Now the session is left
 * alone until the user explicitly signs out (or the request is
 * cancelled), so this page can offer both.
 */
export default async function AccountDeactivatedPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const membership = user ? await getRecoveryMembership(supabase, user.id) : null;
  const deletionResult = membership ? await supabase.rpc("gym_deletion_status", { p_organization_id: membership.organization_id }) : { data: null, error: null };
  const deletion = deletionResult.data;
  const canCancel = membership && (membership.role === "owner" ? !deletionResult.error && (!deletion || deletion.canRestore) : Boolean(membership.deletion_requested_at));
  const deadline = deletion ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(deletion.purgeAfter)) : null;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="font-display text-lg">Account deactivated</span>
      <p className="max-w-sm text-[13px] leading-relaxed text-mute">
        This account&apos;s deletion was requested and it has been deactivated.
      </p>
      {deadline ? <p className="max-w-sm text-[13px] leading-relaxed text-mute">{deletion?.canRestore ? `Your gym can be restored until ${deadline} IST. After that, permanent deletion begins automatically.` : "The gym's recovery window has ended. Permanent cleanup is in progress."}</p> : null}

      {user ? (
        <>
          {canCancel ? <><p className="max-w-sm text-[13px] leading-relaxed text-mute">
            If this wasn&apos;t you, or you&apos;ve changed your mind, you can cancel the request
            below.
          </p>
          <form action={cancelAccountDeletion}>
            <SubmitButton variant="primary" icon={RestoreIcon} pendingLabel="Cancelling…" className="mt-1">
              Cancel deletion request
            </SubmitButton>
          </form>
          </> : <p className="max-w-sm text-[13px] text-mute">{membership?.role === "owner" && deletionResult.error ? "Contact support to check this deletion request." : "Only the gym owner or platform admin can restore a gym during its recovery window."}</p>}
          {!membership ? <Button variant="secondary" icon={BackIcon} href="/select-workspace">Choose gym workspace</Button> : null}
          <form action={signOut}>
            <SubmitButton variant="secondary" icon={SignOutIcon} pendingLabel="Signing out…" className="mt-1">
              Sign out
            </SubmitButton>
          </form>
        </>
      ) : (
        <Button variant="secondary" icon={BackIcon} href="/login" className="mt-1">
          Back to sign in
        </Button>
      )}
    </div>
  );
}
