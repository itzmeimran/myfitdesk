import "server-only";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createServiceClient } from "@/core/db/service-client";

/** Finalize the synchronous server send after its Meta call fails. A browser
 * must never be able to obtain a refund by changing a message's status. */
export async function recordWhatsAppSendFailure(input: {
  organizationId: string;
  messageId: string;
  errorCode: string | null;
  errorMessage: string;
}): Promise<void> {
  const ctx = await getSessionContext();
  if (ctx.organization.id !== input.organizationId || (ctx.role !== "owner" && ctx.role !== "staff")) {
    throw new Error("Not authorized to finalize this WhatsApp message.");
  }
  const service = createServiceClient();
  const { error } = await service
    .from("whatsapp_messages")
    .update({
      status: "failed",
      failed_at: new Date().toISOString(),
      error_code: input.errorCode,
      error_message: input.errorMessage,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", input.messageId)
    .eq("direction", "outbound")
    .in("status", ["queued", "processing", "sent", "failed"]);
  if (error) throw new Error(`Couldn't finalize the failed WhatsApp message: ${error.message}`);
}
