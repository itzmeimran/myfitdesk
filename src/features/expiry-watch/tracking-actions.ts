"use server";

import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "@/core/db/server-client";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import type { ReminderDashboard, ReminderTimeline, ReminderTab, ReminderFilter } from "./tracking-types";
import { getExpiryWatchAutomationSummary, type ExpiryWatchAutomationSummary } from "./queries";
import { getWhatsAppCreditRate } from "@/features/whatsapp/credits";
import { todayIsoInTimeZone } from "@/core/membership/status";

const uuid = z.string().uuid();
const errorMessage = (code: string, fallback: string) => code === "40001" ? "This reminder changed. Refresh and try again."
  : code === "42501" ? "You don't have permission to change this reminder."
    : code === "22023" ? "This reminder is no longer pending, or the action needs a reason. Refresh and try again." : fallback;

export async function getTrackedReminder(id: string) {
  const ctx = await getSessionContext();
  if (ctx.role === "trainer" || !uuid.safeParse(id).success) return { error: "Couldn't find this reminder." };
  const client = await createClient() as unknown as SupabaseClient;
  const { data, error } = await client.from("expiry_reminder_dashboard").select("*").eq("organization_id",ctx.organization.id).eq("id",id).maybeSingle();
  return error || !data ? { error: "Couldn't load this reminder. Please try again." } : { error: null, data };
}

/** Compact state for the existing Needs attention actions in Android. */
export async function getReminderContactStates(branchId:string, subscriptionIds:string[]) {
  const ctx=await getSessionContext(branchId);
  const branch=ctx.branches.find(b=>b.id===branchId);
  if(ctx.role==="trainer" || !branch || !z.array(uuid).max(100).safeParse(subscriptionIds).success) return {error:"Couldn't check reminder status."};
  const client=await createClient();
  // Automatic sending is an optional extra: if the WhatsApp connection or
  // credit lookup fails, report it as unavailable instead of failing the call.
  const apiSend=Promise.all([getExpiryWatchAutomationSummary(client,ctx.organization.id),getWhatsAppCreditRate(client,"utility")])
    .then(([automation,rate])=>automation.connected && automation.creditBalance>=rate).catch(()=>false);
  const [{data,error},apiSendAvailable]=await Promise.all([
    (client as unknown as SupabaseClient).from("expiry_reminders").select("subscription_id,status")
      .eq("organization_id",ctx.organization.id).eq("branch_id",branchId).eq("case_status","active")
      .eq("scheduled_date",todayIsoInTimeZone(branch.timezone)).in("subscription_id",subscriptionIds),
    apiSend,
  ]);
  if(error) return {error:"Couldn't check reminder status. Refresh to try again."};
  return {error:null,states:Object.fromEntries((data ?? []).map(r=>[r.subscription_id,r.status])),apiSendAvailable};
}

export async function getReminderDashboard(branchId: string, tab: ReminderTab = "today", search = "", filter: ReminderFilter = "all", page = 0): Promise<{ error: string | null; data?: ReminderDashboard; automation?: ExpiryWatchAutomationSummary; utilityRate?: number }> {
  const ctx = await getSessionContext(branchId);
  if (ctx.role === "trainer" || !uuid.safeParse(branchId).success || !ctx.branches.some(b => b.id === branchId)) return { error: "Choose an accessible branch." };
  if (!["today","pending","contacted","history","expired","upcoming"].includes(tab) || !["all","today","3","7","contacted","uncontacted","missed"].includes(filter) || !Number.isSafeInteger(page) || page < 0 || page > 100000 || typeof search !== "string") return { error: "Check your reminder filters." };
  const client = await createClient();
  // The automatic-WhatsApp card is an extra: if its lookup fails the reminders
  // still load, with automatic sending shown as not connected.
  const [{ data, error },automation,utilityRate] = await Promise.all([
    (client as unknown as SupabaseClient).rpc("list_expiry_reminders", { p_org: ctx.organization.id, p_branch: branchId, p_tab: tab, p_search: search.slice(0,100), p_filter: filter, p_page: page }),
    getExpiryWatchAutomationSummary(client,ctx.organization.id).catch(():ExpiryWatchAutomationSummary=>({ connected:false,autoNotificationsEnabled:false,expiredReminderEnabled:false,expiryReminderEnabled:false,expiryReminderDays:0,creditBalance:0 })),
    getWhatsAppCreditRate(client,"utility").catch(()=>5),
  ]);
  if (error) console.error("list_expiry_reminders failed", { code: error.code, message: error.message });
  return error ? { error: "Couldn't load reminders. Try again after the reminder update is installed." } : { error: null, data: data as ReminderDashboard,automation,utilityRate };
}

export async function getReminderTimeline(memberId: string, page = 0): Promise<{ error: string | null; data?: ReminderTimeline }> {
  const ctx = await getSessionContext();
  if (ctx.role === "trainer" || !uuid.safeParse(memberId).success || !Number.isSafeInteger(page) || page < 0) return { error: "Couldn't find this member." };
  const client = await createClient() as unknown as SupabaseClient;
  const { data, error } = await client.rpc("expiry_reminder_timeline", { p_org: ctx.organization.id, p_member: memberId, p_page: page });
  return error ? { error: "Couldn't load reminder history. Try again." } : { error: null, data: data as ReminderTimeline };
}

export async function actOnReminder(id: string, action: "opened" | "confirm" | "correct" | "archive" | "follow_up", version: number, note = "", followUp: string | null = null) {
  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer" || !uuid.safeParse(id).success || !Number.isSafeInteger(version) || !["opened","confirm","correct","archive","follow_up"].includes(action) || typeof note !== "string" || (followUp !== null && !z.iso.datetime({ offset: true }).safeParse(followUp).success)) return { error: "Check this reminder and try again." };
  const client = await createClient() as unknown as SupabaseClient;
  // Scope the private, auth-checked RPC to this request's selected workspace too.
  const { data: row } = await client.from("expiry_reminders").select("id").eq("id",id).eq("organization_id",ctx.organization.id).maybeSingle();
  if (!row) return { error: "Couldn't find this reminder." };
  const { data, error } = await client.rpc("act_on_expiry_reminder", { p_id: id, p_action: action, p_version: version, p_note: note.slice(0,500), p_follow_up: followUp });
  if (error) return { error: errorMessage(error.code, "Couldn't update this reminder. Please try again.") };
  revalidatePath("/dashboard/expiry-watch");
  return { error: null, data };
}

export async function setReminderSchedule(offsets: number[]) {
  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only the gym owner can change the schedule." };
  if (!z.array(z.number().int().min(0).max(14)).min(1).max(15).safeParse(offsets).success) return { error: "Choose reminder days between 0 and 14." };
  const client = await createClient() as unknown as SupabaseClient;
  const { error } = await client.rpc("set_expiry_reminder_schedule", { p_org: ctx.organization.id, p_offsets: offsets });
  if (error) return { error: "Couldn't save the reminder schedule. Try again." };
  revalidatePath("/dashboard/expiry-watch");
  return { error: null };
}
