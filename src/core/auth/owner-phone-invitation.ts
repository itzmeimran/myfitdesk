import "server-only";
import { createServiceClient } from "@/core/db/service-client";

type PhoneInvitationIdentity = { email: string; first_name: string | null; last_name: string | null };

/** Retryable provisioning. Authorization comes from an existing, pending
 * invitation; the linking RPC trusts only server-owned app_metadata. */
export async function ensureOwnerPhoneIdentity(invitationId: string, invitation: PhoneInvitationIdentity): Promise<string | null> {
  const service = createServiceClient();
  const existing = await service.rpc("link_gym_owner_phone_identity", { p_invitation_id: invitationId });
  if (existing.error) return null;
  if (existing.data) return existing.data;
  await service.auth.admin.createUser({
    email: invitation.email, email_confirm: true,
    app_metadata: { gym_owner_phone_invitation_id: invitationId },
    user_metadata: { first_name: invitation.first_name, last_name: invitation.last_name },
  });
  // Also recovers a concurrent create or a successful request whose response was lost.
  const linked = await service.rpc("link_gym_owner_phone_identity", { p_invitation_id: invitationId });
  return linked.error ? null : linked.data;
}
