import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { sendEmail } from "@/features/email/email.service";
import { membershipCreatedEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { createNotification } from "@/features/notifications/create-notification";
import { enqueueFirstMembershipWelcome } from "@/features/whatsapp/member-welcome";

type OrganizationContactRow = Parameters<typeof gymContactInfoFromOrg>[0];

export type MembershipCreatedEffects = {
  organizationId: string;
  gymName: string;
  branchId: string;
  memberId: string;
  subscriptionId: string;
  planName: string;
  startDate: string;
  endDate: string;
  amountMinor: number;
  currency: string;
  /** "Membership sold" / "Membership changed" / "Membership renewed" — the
   * caller knows which of those actually happened. */
  notificationTitle: string;
  createdBy?: string | null;
  /** The caller is writing one combined notification for the whole action
   * (member added + membership sold + payment taken), so this one must not
   * add a second row — and with it a second badge count and push. The member's
   * email still goes out. */
  skipNotification?: boolean;
  /** Passed when the caller already holds the organization row (every
   * signed-in path does). Loaded here otherwise — a gateway webhook has no
   * session and therefore no organization in hand. */
  organization?: OrganizationContactRow | null;
};

/**
 * The two things that always follow a term being created: an in-app
 * notification and the member's "your membership is set up" email.
 *
 * Shared rather than copied because a term is now created down two
 * different paths — immediately (cash/card, via sellMembershipCore) and
 * deferred (a legacy/gateway pending payment materialising its intent once
 * the money is confirmed). That member must get exactly the same
 * confirmation as one who paid cash; before this was shared, only the cash
 * path had it.
 *
 * Neither effect is allowed to fail the mutation that triggered it — the
 * notification swallows its own errors, and the email runs in `after()`.
 */
export async function recordMembershipCreated(
  supabase: SupabaseClient<Database>,
  input: MembershipCreatedEffects,
): Promise<void> {
  const amountLabel = formatMinor(input.amountMinor, input.currency);

  const {
    organizationId,
    gymName,
    memberId,
    planName,
    startDate,
    endDate,
    organization,
  } = input;

  after(async () => {
    // The notification is written here, after the response, so the person
    // saving a membership isn't kept waiting on an insert they never see. A
    // failure is logged by createNotification; it must not stop the email.
    if (!input.skipNotification) {
      try {
        await createNotification(supabase, {
          organizationId: input.organizationId,
          branchId: input.branchId,
          type: "plan_changed",
          title: input.notificationTitle,
          description: `${input.planName} — ${amountLabel}`,
          entityType: "member_subscription",
          entityId: input.subscriptionId,
          createdBy: input.createdBy ?? null,
        });
      } catch (error) {
        console.error("membership notification failed:", error);
      }
    }

    const welcome = await enqueueFirstMembershipWelcome(supabase, {
      organizationId,
      gymName,
      memberId,
      subscriptionId: input.subscriptionId,
    });
    if (welcome.outcome === "failed") {
      console.error("member WhatsApp welcome enqueue failed:", welcome.error);
    }

    const { data: member } = await supabase
      .from("members")
      .select("email, first_name, last_name")
      .eq("organization_id", organizationId)
      .eq("id", memberId)
      .maybeSingle();
    if (!member?.email) return;

    let org = organization ?? null;
    if (!org) {
      const { data } = await supabase
        .from("organizations")
        .select("address_line, city, state, postal_code, contact_phone, contact_email, opens_at, closes_at")
        .eq("id", organizationId)
        .maybeSingle();
      org = data ?? null;
    }

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
    const { subject, html, text } = membershipCreatedEmail({
      memberName,
      gymName,
      membershipName: planName,
      startDate: formatIsoDateForDisplay(startDate),
      expiryDate: formatIsoDateForDisplay(endDate),
      amount: amountLabel,
      gymInfo: gymContactInfoFromOrg(org ?? {}),
    });
    await sendEmail({
      to: member.email,
      subject,
      html,
      text,
      organizationId,
      memberId,
      emailType: "membership_created",
    });
  });
}
