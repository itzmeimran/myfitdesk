import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  pickCurrentTerm,
  deriveMemberStatus,
  deriveBulkReminderCategory,
  todayIsoInTimeZone,
  type BulkReminderCategory,
} from "@/core/membership/status";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { smsTemplateIdFor } from "@/core/sms/config";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { findManagedMappingForInternalKey, isManagedTemplateSendable } from "@/features/whatsapp/meta-managed-templates";
import { DEFAULT_BULK_MESSAGES } from "./templates";

export type BulkCandidate = {
  memberId: string;
  subscriptionId: string | null;
  name: string;
  phone: string | null;
  planName: string | null;
  endDate: string | null;
  /** migration 0075 — excluded from WhatsApp sends when true (spec section
   * 11's consent requirement). Never affects SMS eligibility. */
  whatsappOptedOut: boolean;
};

export type BulkCandidatesByCategory = Record<BulkReminderCategory, BulkCandidate[]>;

/**
 * Every member on this branch bucketed into due/expiring_soon/expired.
 * Reuses `deriveBulkReminderCategory` (itself built on
 * `deriveMembershipStatus`/`pickCurrentTerm`) — the exact same source of
 * truth the Members list and Overview tiles already use — so this feature
 * can never disagree with them about who is expiring or expired. Mirrors
 * `listMembersWithStatus`'s own fetch-members-then-fetch-terms shape.
 */
export async function listBulkReminderCandidates(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
  gracePeriodDays: number,
): Promise<BulkCandidatesByCategory> {
  const todayIso = todayIsoInTimeZone(timezone);
  const result: BulkCandidatesByCategory = { due: [], expiring_soon: [], expired: [] };

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null);
  if (membersError) throw new Error(`Failed to load members: ${membersError.message}`);
  if (!members || members.length === 0) return result;

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, plan_name_snapshot, start_date, end_date, status, group_id")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .in(
      "member_id",
      members.map((m) => m.id),
    );
  if (subsError) throw new Error(`Failed to load memberships: ${subsError.message}`);

  const termsByMember = new Map<string, NonNullable<typeof subs>>();
  for (const s of subs ?? []) {
    const list = termsByMember.get(s.member_id);
    if (list) list.push(s);
    else termsByMember.set(s.member_id, [s]);
  }

  for (const m of members) {
    const terms = termsByMember.get(m.id) ?? [];
    const current = pickCurrentTerm(terms, todayIso);
    // A paid continuation means the old row is historical, even though it
    // is still the term in use today. Do not put that member back into an
    // expiry-message batch after they have renewed.
    if (deriveMemberStatus(terms, todayIso, gracePeriodDays) === "Active") continue;
    const category = deriveBulkReminderCategory(current, todayIso, gracePeriodDays);
    if (!category) continue;
    result[category].push({
      memberId: m.id,
      subscriptionId: current?.id ?? null,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      phone: m.phone_e164,
      planName: current?.plan_name_snapshot ?? null,
      endDate: current?.end_date ?? null,
      whatsappOptedOut: m.whatsapp_opt_out ?? false,
    });
  }

  return result;
}

export type BulkCategoryCounts = { total: number; eligible: number };

/** `total` is every member in the category; `eligible` is how many of them
 * have a valid mobile number and would actually receive anything — req 3's
 * "do not send messages to members who do not have a valid mobile number"
 * and req 12's "clearly display recipient count before sending" both need
 * this distinction shown, not just the raw category size. */
export function summarizeBulkCandidates(list: BulkCandidate[]): BulkCategoryCounts {
  return { total: list.length, eligible: list.filter((c) => Boolean(c.phone)).length };
}

export type BulkMessageTemplates = Record<BulkReminderCategory, string>;

/** The effective message per category — an owner's saved override
 * (bulk_message_templates) when one exists and isn't blank, the built-in
 * default otherwise. */
export async function getBulkMessageTemplates(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<BulkMessageTemplates> {
  const { data, error } = await supabase
    .from("bulk_message_templates")
    .select("due_message, expiring_soon_message, expired_message")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error && !isMissingTableError(error)) {
    throw new Error(`Failed to load message templates: ${error.message}`);
  }

  return {
    due: data?.due_message?.trim() || DEFAULT_BULK_MESSAGES.due,
    expiring_soon: data?.expiring_soon_message?.trim() || DEFAULT_BULK_MESSAGES.expiring_soon,
    expired: data?.expired_message?.trim() || DEFAULT_BULK_MESSAGES.expired,
  };
}

export type ChannelAvailability = {
  whatsapp: Record<BulkReminderCategory, boolean>;
  sms: Record<BulkReminderCategory, boolean>;
};

/** Whether each channel is actually usable right now — WhatsApp needs a
 * connected integration for this org, SMS needs (per category) MSG91's auth
 * key/sender plus that category's own DLT template id. Read once and passed
 * down so the page, the confirmation sheet and the send action can't
 * disagree about what's available. */
export async function getChannelAvailability(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<ChannelAvailability> {
  const sender = await resolveWhatsAppSender(supabase, organizationId);
  const whatsappAvailable = (key: "membership_due" | "membership_expiry" | "membership_expired") =>
    sender.mode === "own_waba" || (sender.mode === "managed" && isManagedTemplateSendable(findManagedMappingForInternalKey(key)));
  return {
    whatsapp: {
      due: whatsappAvailable("membership_due"),
      expiring_soon: whatsappAvailable("membership_expiry"),
      expired: whatsappAvailable("membership_expired"),
    },
    sms: {
      due: Boolean(smsTemplateIdFor("due")),
      expiring_soon: Boolean(smsTemplateIdFor("expiring_soon")),
      expired: Boolean(smsTemplateIdFor("expired")),
    },
  };
}

export type BroadcastMember = { id: string; name: string; phone: string | null };

export type CommunicationGroup = {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  createdAt: string;
};

export async function listCommunicationGroups(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<CommunicationGroup[]> {
  const { data: groups, error } = await supabase
    .from("communication_groups")
    .select("id, name, description, created_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("name");
  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load communication groups: ${error.message}`);
  }
  const ids = (groups ?? []).map((group) => group.id);
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: memberships, error: membershipError } = await supabase
      .from("communication_group_members")
      .select("group_id")
      .in("group_id", ids);
    if (membershipError && !isMissingTableError(membershipError)) {
      throw new Error(`Failed to count communication group members: ${membershipError.message}`);
    }
    for (const membership of memberships ?? []) {
      counts.set(membership.group_id, (counts.get(membership.group_id) ?? 0) + 1);
    }
  }
  return (groups ?? []).map((group) => ({
    id: group.id,
    name: group.name,
    description: group.description,
    memberCount: counts.get(group.id) ?? 0,
    createdAt: group.created_at,
  }));
}

const MAX_BROADCAST_MEMBERS = 500;

/**
 * Every member on this branch, name + phone only — the "everyone" audience
 * a general-purpose message library template needs (a Festival Wishes or
 * Gym Closed notice isn't scoped to renewal status the way
 * listBulkReminderCandidates is). Deliberately lighter than
 * listMembersWithStatus: no per-member subscription lookup or avatar
 * resolution, since a broadcast audience list only needs who to message,
 * not their membership status.
 *
 * Capped at MAX_BROADCAST_MEMBERS (well under listMembersWithStatus's own
 * 2000-row fetch cap) because this list is meant to be rendered as rows in
 * a sheet with a per-row action, not paginated like the Members screen —
 * `truncated` tells the caller when to say so.
 */
export async function listBranchMembersForBroadcast(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<{ members: BroadcastMember[]; truncated: boolean }> {
  const { data, error } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .order("first_name", { ascending: true })
    .limit(MAX_BROADCAST_MEMBERS);

  if (error) throw new Error(`Failed to load members: ${error.message}`);

  const members = (data ?? []).map((m) => ({
    id: m.id,
    name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
    phone: m.phone_e164,
  }));

  return { members, truncated: members.length >= MAX_BROADCAST_MEMBERS };
}

export type BulkRunStatus =
  | "draft"
  | "scheduled"
  | "queuing"
  | "running"
  | "completed"
  | "partially_failed"
  | "failed"
  | "cancelled";

export type BulkRunRow = {
  id: string;
  channel: "sms" | "whatsapp";
  category: BulkReminderCategory | "broadcast";
  templateName: string | null;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  skippedNoPhoneCount: number;
  status: BulkRunStatus;
  createdAt: string;
  completedAt: string | null;
  /** migration 0085 — null for every run created before scheduling existed
   * (they were all "send now"), and for a "send now" run created since. */
  scheduledAt: string | null;
  timezone: string;
  creditsRequired: number | null;
  creditsConsumed: number;
  errorMessage: string | null;
};

/** Recent sends AND scheduled campaigns for this org, newest-scheduled/
 * newest-created first — the visible half of the audit trail (req 8); the
 * full per-recipient detail lives in bulk_communication_recipients for
 * anyone who needs to dig further via SQL. */
export async function listRecentBulkRuns(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 15,
): Promise<BulkRunRow[]> {
  const { data, error } = await supabase
    .from("bulk_communication_runs")
    .select(
      "id, channel, category, meta_template_name, total_recipients, sent_count, failed_count, skipped_no_phone_count, status, created_at, completed_at, scheduled_at, timezone, credits_required, credits_consumed, error_message",
    )
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return [];
    throw new Error(`Failed to load recent sends: ${error.message}`);
  }

  return (data ?? []).map((r) => ({
    id: r.id,
    channel: r.channel,
    category: r.category,
    templateName: r.meta_template_name,
    totalRecipients: r.total_recipients,
    sentCount: r.sent_count,
    failedCount: r.failed_count,
    skippedNoPhoneCount: r.skipped_no_phone_count,
    status: r.status as BulkRunStatus,
    createdAt: r.created_at,
    completedAt: r.completed_at,
    scheduledAt: r.scheduled_at ?? null,
    timezone: r.timezone ?? "Asia/Kolkata",
    creditsRequired: r.credits_required ?? null,
    creditsConsumed: r.credits_consumed ?? 0,
    errorMessage: r.error_message ?? null,
  }));
}
