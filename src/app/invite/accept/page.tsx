import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { signOut } from "@/features/auth/actions";
import { AcceptInviteForm } from "./AcceptInviteForm";
import { SubmitButton } from "@/components/SubmitButton";

export default async function AcceptInvitePage() {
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
            pendingLabel="Signing out…"
            className="mt-1 border-[1.5px] border-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.98]"
          >
            Sign out
          </SubmitButton>
        </form>
      </div>
    );
  }

  return (
    <AcceptInviteForm
      organizationName={invitation.organization_name_snapshot}
      role={invitation.role}
    />
  );
}
