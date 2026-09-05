import Link from "next/link";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { cancelAccountDeletion } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { RestoreIcon, SignOutIcon } from "@/core/ui/icons";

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

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="font-display text-lg">Account deactivated</span>
      <p className="max-w-sm text-[13px] leading-relaxed text-mute">
        This account&apos;s deletion was requested and it has been deactivated.
      </p>

      {user ? (
        <>
          <p className="max-w-sm text-[13px] leading-relaxed text-mute">
            If this wasn&apos;t you, or you&apos;ve changed your mind, you can cancel the request
            below.
          </p>
          <form action={cancelAccountDeletion}>
            <SubmitButton
              icon={RestoreIcon}
              pendingLabel="Cancelling…"
              className="mt-1 border-[1.5px] border-ink bg-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-hi transition hover:bg-paper hover:text-ink"
            >
              Cancel deletion request
            </SubmitButton>
          </form>
          <form action={signOut}>
            <SubmitButton
              icon={SignOutIcon}
              pendingLabel="Signing out…"
              className="mt-1 border-[1.5px] border-line px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-mute transition hover:border-ink hover:text-ink"
            >
              Sign out
            </SubmitButton>
          </form>
        </>
      ) : (
        <Link
          href="/login"
          className="mt-1 border-[1.5px] border-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi"
        >
          Back to sign in
        </Link>
      )}
    </div>
  );
}
