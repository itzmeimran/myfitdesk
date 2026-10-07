"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { getRecoveryMembership } from "./recovery-membership";

// Deliberately doesn't call getSessionContext() — that function redirects
// to this very page whenever deletion_requested_at is set (see
// src/core/auth/get-session-context.ts), which would just bounce this
// action back to itself instead of running. Resolves identity directly
// off the RLS-scoped client instead, the same way getSessionContext()
// does internally, just without its blocking checks.

/**
 * Clears whichever deletion flag applies to the caller — their own
 * staff_memberships row if they're staff/trainer (via the
 * clear_own_staff_deletion RPC, migration 0022, since that table has no
 * "update your own row" RLS policy for non-owners), or the whole
 * organization's flag if they're the owner (the restore RPC enforces owner
 * access and the gym's recovery deadline). A plain
 * `<form action={cancelAccountDeletion}>` (not bound via useActionState),
 * so failures throw rather than returning an error object to display —
 * same convention as this app's other void form actions (revokeInvitation,
 * archivePlan, cancelPendingPayment).
 */
export async function cancelAccountDeletion(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("You're signed out — sign in again to cancel this request.");
  }

  const membership = await getRecoveryMembership(supabase, user.id);
  if (!membership) {
    throw new Error("Choose your gym workspace before cancelling this request.");
  }

  if (membership.role === "owner") {
    const { error } = await supabase.rpc("restore_gym_deletion", { p_organization_id: membership.organization_id });
    if (error) {
      throw new Error(`Couldn't cancel this request: ${error.message}`);
    }
  } else {
    const { error } = await supabase.rpc("clear_own_staff_deletion");
    if (error) {
      throw new Error(`Couldn't cancel this request: ${error.message}`);
    }
  }

  redirect("/dashboard");
}
