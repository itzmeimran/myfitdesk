"use server";

import { randomInt, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { sendSystemEmail } from "@/features/email/system-email";

export async function ownerEmailAction(org: string, _previous: string, form: FormData): Promise<string> {
  const client = await createClient();
  const { data: target, error } = await client.rpc("owner_email_status", { p_org: org });
  if (error || !target) return "Email verification is unavailable for this gym.";
  if (target.verified) return "Email verified.";
  if (form.get("operation") === "verify") {
    const code = String(form.get("code") ?? "").trim();
    if (!/^[0-9]{6}$/.test(code)) return "Enter the six-digit email code.";
    const { data: verified, error } = await client.rpc("verify_owner_email_code", { p_org: org, p_code: code });
    if (error) return "Could not verify the code. Try again.";
    if (!verified) return "Invalid or expired code. Check the email or request a fresh code.";
    revalidatePath("/dashboard", "layout");
    return "Email verified.";
  }

  if (form.get("operation") !== "send") return "Choose a verification action.";
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const nonce = randomUUID();
  const service = createServiceClient();
  const { data: status, error: issueError } = await service.rpc("issue_owner_email_code", {
    p_invitation: target.invitationId, p_email: target.email, p_code: code, p_nonce: nonce,
  });
  if (status === "cooldown") return "Wait a minute before requesting another code.";
  if (issueError || status !== "issued") return "Could not issue a code. Refresh and try again.";
  const text = `Your MyFitDesk email verification code is ${code}. It expires in 10 minutes. Enter it on your dashboard or give it to the MyFitDesk admin helping you verify this address. This code only verifies the email address.`;
  const sent = await sendSystemEmail({ to: target.email, subject: "Verify your MyFitDesk email", text, html: `<p>${text}</p>` });
  if (!sent.ok) {
    await service.rpc("cancel_owner_email_code", { p_invitation: target.invitationId, p_nonce: nonce });
    return "Email delivery failed. Try again in a minute.";
  }
  return `Verification code sent to ${target.email}.`;
}
