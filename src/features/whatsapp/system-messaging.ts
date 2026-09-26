import "server-only";
import {
  ensureManagedWebhookSubscription,
  resolveManagedWhatsAppSender,
} from "@/features/whatsapp/server/sender-resolution";
import {
  getTemplateBodyParameterNames,
  getTemplateBodyParameterCount,
  getWhatsAppTemplateMetadata,
  sendAuthenticationTemplateMessage,
  sendNamedTemplateMessage,
  sendTemplateMessage,
} from "@/features/whatsapp/server/graph-client";
import { WHATSAPP_SYSTEM_TEMPLATES } from "@/features/whatsapp/templates";

type InvitationValues = {
  memberName: string;
  gymName: string;
  role: string;
  branchName: string;
};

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
    inviter_name: values.gymName,
    gym_inviter_name: values.gymName,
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

export async function sendMemberInvitation(input: InvitationValues & { to: string }) {
  const sender = requireManagedSender();
  await ensureManagedWebhookSubscription(sender);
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

export async function sendLoginOtp(input: { to: string; code: string }) {
  const sender = requireManagedSender();
  await ensureManagedWebhookSubscription(sender);
  const template = await getWhatsAppTemplateMetadata({
    wabaId: sender.wabaId,
    accessToken: sender.accessToken,
    templateName: WHATSAPP_SYSTEM_TEMPLATES.LOGIN_OTP,
    preferredLanguage: "en",
  });
  if (String(template.category).toUpperCase() !== "AUTHENTICATION") {
    throw new Error("The approved login_otp template is not an authentication template.");
  }
  return sendAuthenticationTemplateMessage({
    phoneNumberId: sender.phoneNumberId,
    accessToken: sender.accessToken,
    to: input.to,
    templateName: template.name,
    languageCode: template.language,
    code: input.code,
  });
}
