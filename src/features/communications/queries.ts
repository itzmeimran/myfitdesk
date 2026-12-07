import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  bookedStartDate,
  deriveMemberStatus,
  resolveBulkReminderTarget,
  todayIsoInTimeZone,
  type BulkReminderCategory,
  type MembershipStatus,
} from "@/core/membership/status";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { smsTemplateIdFor } from "@/core/sms/config";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { findManagedMappingForInternalKey, isManagedTemplateSendable } from "@/features/whatsapp/meta-managed-templates";
import { reminderTemplateKey, DEFAULT_BULK_MESSAGES } from "./templates";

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
    // A paid continuation means the old row is historical, even though it
    // is still the term in use today — resolveBulkReminderTarget follows the
    // chain, so a renewed member is neither re-messaged as expired nor sent
    // the old row's date.
    const target = resolveBulkReminderTarget(terms, todayIso);
    if (!target) continue;
    const { term: current, category } = target;
    result[category].push({
      memberId: m.id,
      subscriptionId: current.id,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      phone: m.phone_e164,
      planName: current.plan_name_snapshot ?? null,
      endDate: current.end_date,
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
  managedWhatsApp: boolean;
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
    managedWhatsApp: sender.mode === "managed",
    whatsapp: {
      due: whatsappAvailable(reminderTemplateKey("due", sender.mode === "managed")),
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

export type BroadcastMember = {
  id: string;
  name: string;
  phone: string | null;
  /** Derived the same way the Members list and Overview tiles derive it. */
  status: MembershipStatus;
  /** Start date of a paid term that hasn't begun, when that is why `status`
   * reads "No plan" — lets the picker say "Starts 7 Oct". Null otherwise. */
  startsOn: string | null;
  /** migration 0075 — never messaged on WhatsApp while true. */
  optedOut: boolean;
};

export type CommunicationGroup = {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
};

const PAGE_SIZE = 1000;

export async function listCommunicationGroups(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<CommunicationGroup[]> {
  const { data: groups, error } = await supabase
    .from("communication_groups")
    .select("id, name, description, created_at, updated_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("updated_at", { ascending: false });
  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load audiences: ${error.message}`);
  }
  const ids = (groups ?? []).map((group) => group.id);
  const membersByGroup = new Map<string, string[]>();
  if (ids.length > 0) {
    // PostgREST caps a response at 1000 rows, and several audiences of a few
    // hundred members each add up past that — page through, or the counts
    // (and the member list an edit starts from) silently come back short.
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data: memberships, error: membershipError } = await supabase
        .from("communication_group_members")
        .select("group_id, member_id")
        .in("group_id", ids)
        .order("group_id")
        .order("member_id")
        .range(from, from + PAGE_SIZE - 1);
      if (membershipError) {
        if (isMissingTableError(membershipError)) break;
        throw new Error(`Failed to load audience members: ${membershipError.message}`);
      }
      for (const membership of memberships ?? []) {
        const list = membersByGroup.get(membership.group_id);
        if (list) list.push(membership.member_id);
        else membersByGroup.set(membership.group_id, [membership.member_id]);
      }
      if ((memberships ?? []).length < PAGE_SIZE) break;
    }
  }
  return (groups ?? []).map((group) => {
    const memberIds = membersByGroup.get(group.id) ?? [];
    return {
      id: group.id,
      name: group.name,
      description: group.description,
      memberCount: memberIds.length,
      memberIds,
      createdAt: group.created_at,
      updatedAt: group.updated_at,
    };
  });
}

const MAX_BROADCAST_MEMBERS = 500;
const SUBSCRIPTION_CHUNK = 100;

/**
 * Every active member on this branch with the one thing a broadcast audience
 * needs to be chosen sensibly: who they are, whether WhatsApp can reach them,
 * and where their membership stands. Only `status = 'active'` members are
 * listed because that is exactly who a broadcast sends to — offering anyone
 * else would be offering people the send silently skips.
 *
 * Membership status reuses `deriveMemberStatus`/`pickCurrentTerm`, so it can
 * never disagree with the Members list. Capped at MAX_BROADCAST_MEMBERS (a
 * scrollable selector, not a paginated screen); `truncated` says so.
 */
export async function listBranchMembersForBroadcast(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
): Promise<{ members: BroadcastMember[]; truncated: boolean }> {
  const { data, error } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .is("deleted_at", null)
    .order("first_name", { ascending: true })
    .limit(MAX_BROADCAST_MEMBERS);

  if (error) throw new Error(`Failed to load members: ${error.message}`);
  const rows = data ?? [];

  const termsByMember = new Map<string, { id: string; start_date: string; end_date: string; status: string; group_id: string }[]>();
  for (let i = 0; i < rows.length; i += SUBSCRIPTION_CHUNK) {
    const { data: subs, error: subsError } = await supabase
      .from("member_subscriptions")
      .select("id, member_id, start_date, end_date, status, group_id")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .in("member_id", rows.slice(i, i + SUBSCRIPTION_CHUNK).map((m) => m.id));
    if (subsError) throw new Error(`Failed to load memberships: ${subsError.message}`);
    for (const sub of subs ?? []) {
      const list = termsByMember.get(sub.member_id);
      if (list) list.push(sub);
      else termsByMember.set(sub.member_id, [sub]);
    }
  }

  const today = todayIsoInTimeZone(timezone);
  const members = rows.map((m) => {
    const terms = termsByMember.get(m.id) ?? [];
    return {
      id: m.id,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      phone: m.phone_e164,
      status: deriveMemberStatus(terms, today),
      startsOn: bookedStartDate(terms, today),
      optedOut: m.whatsapp_opt_out ?? false,
    };
  });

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
  /** The saved audience a broadcast went to; null for a status reminder. */
  groupId: string | null;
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

const RUN_COLUMNS =
  "id, channel, category, group_id, meta_template_name, total_recipients, sent_count, failed_count, skipped_no_phone_count, status, created_at, completed_at, scheduled_at, timezone, credits_required, credits_consumed, error_message";

function toBulkRunRow(r: {
  id: string;
  channel: "sms" | "whatsapp";
  category: BulkReminderCategory | "broadcast";
  group_id: string | null;
  meta_template_name: string | null;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  skipped_no_phone_count: number;
  status: string;
  created_at: string;
  completed_at: string | null;
  scheduled_at: string | null;
  timezone: string | null;
  credits_required: number | null;
  credits_consumed: number | null;
  error_message: string | null;
}): BulkRunRow {
  return {
    id: r.id,
    channel: r.channel,
    category: r.category,
    groupId: r.group_id ?? null,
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
  };
}

/**
 * What the Broadcast Activity section shows for one branch: every campaign
 * still waiting for its time (all of them — a cap here would silently hide a
 * scheduled send), and the most recent ones that already ran or were stopped.
 * Two queries rather than one capped list, so a burst of recent sends can
 * never push a scheduled campaign out of view.
 */
export async function listBroadcastActivity(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  historyLimit = 25,
): Promise<{ upcoming: BulkRunRow[]; history: BulkRunRow[] }> {
  const [upcomingResult, historyResult] = await Promise.all([
    supabase
      .from("bulk_communication_runs")
      .select(RUN_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "scheduled")
      .order("scheduled_at", { ascending: true })
      .limit(100),
    supabase
      .from("bulk_communication_runs")
      .select(RUN_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .neq("status", "scheduled")
      .order("created_at", { ascending: false })
      .limit(historyLimit),
  ]);

  for (const result of [upcomingResult, historyResult]) {
    if (result.error) {
      if (isMissingTableError(result.error) || isMissingColumnError(result.error)) return { upcoming: [], history: [] };
      throw new Error(`Failed to load broadcast activity: ${result.error.message}`);
    }
  }
  return {
    upcoming: (upcomingResult.data ?? []).map(toBulkRunRow),
    history: (historyResult.data ?? []).map(toBulkRunRow),
  };
}
