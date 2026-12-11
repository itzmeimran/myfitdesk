import { gymOperationLocked } from "@/core/auth/gym-restrictions";
import { createClient } from "@/core/db/server-client";
import "server-only";
import {
  ensureManagedWebhookSubscription,
  resolveManagedWhatsAppSender,
} from "@/features/whatsapp/server/sender-resolution";
import {
  getTemplateBodyParameterNames,
  getTemplateBodyParameterCount,
  getWhatsAppTemplateMetadata,
  MetaGraphError,
  sendAuthenticationTemplateMessage,
  sendNamedTemplateMessage,
  sendTemplateMessage,
  type WhatsAppTemplateMetadata,
} from "@/features/whatsapp/server/graph-client";
import { WHATSAPP_SYSTEM_TEMPLATES } from "@/features/whatsapp/templates";
import { describeMetaError } from "@/features/whatsapp/errors";

type InvitationValues = {
  memberName: string;
  gymName: string;
  inviterName: string;
  role: string;
  branchName: string;
};

// Login is a latency-sensitive path. The approved authentication template's
// language/category rarely changes, while reading it from Meta on every click
// adds a full Graph round trip before the message can even be submitted. Keep
// a short server-instance cache; Meta's send endpoint remains authoritative
// and will reject a template that is paused or removed during this window.
const LOGIN_OTP_TEMPLATE_CACHE_MS = 10 * 60 * 1000;
let loginOtpTemplateCache:
  | { wabaId: string; expiresAt: number; template: WhatsAppTemplateMetadata }
  | undefined;
let loginOtpTemplateRequest:
  | { wabaId: string; promise: Promise<WhatsAppTemplateMetadata> }
  | undefined;

async function getLoginOtpTemplate(sender: ReturnType<typeof requireManagedSender>) {
  if (
    loginOtpTemplateCache?.wabaId === sender.wabaId &&
    loginOtpTemplateCache.expiresAt > Date.now()
  ) {
    return loginOtpTemplateCache.template;
  }

  if (loginOtpTemplateRequest?.wabaId === sender.wabaId) {
    return loginOtpTemplateRequest.promise;
  }

  const promise = getWhatsAppTemplateMetadata({
    wabaId: sender.wabaId,
    accessToken: sender.accessToken,
    templateName: WHATSAPP_SYSTEM_TEMPLATES.LOGIN_OTP,
    preferredLanguage: "en",
  }).then((template) => {
    if (String(template.category).toUpperCase() !== "AUTHENTICATION") {
      throw new Error("The approved login_otp template is not an authentication template.");
    }
    loginOtpTemplateCache = {
      wabaId: sender.wabaId,
      expiresAt: Date.now() + LOGIN_OTP_TEMPLATE_CACHE_MS,
      template,
    };
    return template;
  });

  loginOtpTemplateRequest = { wabaId: sender.wabaId, promise };
  try {
    return await promise;
  } finally {
    if (loginOtpTemplateRequest?.promise === promise) loginOtpTemplateRequest = undefined;
  }
}

function requireManagedSender(): {
  mode: "managed";
  phoneNumberId: string;
  accessToken: string;
  wabaId: string;
} {
  const sender = resolveManagedWhatsAppSender();
  if (!sender || !sender.wabaId) {
    throw new Error("MyFitDesk's managed WhatsApp sender is not fully configured.");
  }
  return { ...sender, wabaId: sender.wabaId };
}

/** Maps the approved template's actual named parameters. Aliases cover the
 * names Meta exposes for the four business values in the approved template;
 * an unknown parameter fails closed instead of receiving a guessed value. */
function memberInvitationNamedValues(names: string[], values: InvitationValues): Record<string, string> {
  const aliases: Record<string, string> = {
    name: values.memberName,
    member_name: values.memberName,
    person_name: values.memberName,
    team_member_name: values.memberName,
    staff_name: values.memberName,
    gym_name: values.gymName,
    // The production template calls the person who added the member
    // `invitee_name`, even though that person is grammatically the inviter.
    // Support both spellings and send the authenticated owner's name.
    invitee_name: values.inviterName,
    inviter_name: values.inviterName,
    gym_inviter_name: values.inviterName,
    organization_name: values.gymName,
    business_name: values.gymName,
    role: values.role,
    role_name: values.role,
    branch: values.branchName,
    branch_name: values.branchName,
  };

  const unknown = names.filter((name) => aliases[name] === undefined);
  if (unknown.length) {
    throw new Error(`The approved member_invitation template has unsupported variables: ${unknown.join(", ")}.`);
  }
  return Object.fromEntries(names.map((name) => [name, aliases[name]]));
}

/** A safe, actionable message for the owner-facing create/resend UI. */
export function describeMemberInvitationError(error: unknown): string {
  if (error instanceof MetaGraphError) {
    return describeMetaError(error.code);
  }
  if (error instanceof Error) {
    if (error.message.includes("managed WhatsApp sender is not fully configured")) {
      return "MyFitDesk's WhatsApp sender isn't fully configured yet. Contact support before retrying.";
    }
    if (error.message.includes("member_invitation template")) {
      return "The WhatsApp invitation template isn't configured correctly. Contact support before retrying.";
    }
  }
  return "WhatsApp couldn't send this invitation right now. Try again shortly.";
}

export async function sendMemberInvitation(input: InvitationValues & { to: string; organizationId: string }) {
  if (await gymOperationLocked(await createClient(), input.organizationId, "block_whatsapp")) throw new Error("WhatsApp is paused for this gym.");
  const sender = requireManagedSender();
  // Webhook subscription lets us observe delivery receipts, but it is not a
  // prerequisite for Meta to accept an outbound message. The regular managed
  // send path already treats this as best-effort; invitations must do the
  // same, otherwise a webhook permission/configuration issue blocks both the
  // initial invite and every resend even when the messages endpoint works.
  try {
    await ensureManagedWebhookSubscription(sender);
  } catch (error) {
    console.error(
      "Failed to subscribe the managed WhatsApp WABA before sending a team invitation",
      error instanceof Error ? error.message : error,
    );
  }
  const template = await getWhatsAppTemplateMetadata({
    wabaId: sender.wabaId,
    accessToken: sender.accessToken,
    templateName: WHATSAPP_SYSTEM_TEMPLATES.MEMBER_INVITATION,
    preferredLanguage: "en",
  });

  if (template.parameterFormat === "named") {
    const names = getTemplateBodyParameterNames(template);
    if (names.length !== 4) {
      throw new Error(`The approved member_invitation template expects ${names.length} named body values, not 4.`);
    }
    return sendNamedTemplateMessage({
      phoneNumberId: sender.phoneNumberId,
      accessToken: sender.accessToken,
      to: input.to,
      templateName: template.name,
      languageCode: template.language,
      namedParameters: memberInvitationNamedValues(names, input),
    });
  }

  // Positional order is the approved member_invitation contract supplied
  // with this feature: member, gym/inviter, role, branch. The live lookup
  // above still verifies the real template is approved and chooses its real
  // language/format; the order lives here once, never at call sites.
  const expectedCount = getTemplateBodyParameterCount(template);
  if (expectedCount !== 4) {
    throw new Error(`The approved member_invitation template expects ${expectedCount} body values, not 4.`);
  }
  return sendTemplateMessage({
    phoneNumberId: sender.phoneNumberId,
    accessToken: sender.accessToken,
    to: input.to,
    templateName: template.name,
    languageCode: template.language,
    bodyParameters: [input.memberName, input.gymName, input.role, input.branchName],
  });
}

export async function sendLoginOtp(input: { to: string; code: string; callbackId?: string }) {
  const sender = requireManagedSender();
  // Webhook subscription is observability setup, not a prerequisite for an
  // outbound authentication message. Keeping it out of this critical path
  // removes another Meta round trip (and up to a 20-second timeout) from a
  // user's click. Other managed-send/setup paths still verify it normally.
  const template = await getLoginOtpTemplate(sender);
  return sendAuthenticationTemplateMessage({
    phoneNumberId: sender.phoneNumberId,
    accessToken: sender.accessToken,
    to: input.to,
    templateName: template.name,
    languageCode: template.language,
    code: input.code,
    callbackId: input.callbackId,
  });
}
