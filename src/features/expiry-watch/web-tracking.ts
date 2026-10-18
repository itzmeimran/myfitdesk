"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getMemberAvatarUrls } from "@/core/storage/avatar-storage";
import { getReminderDashboard } from "./tracking-actions";
import type { ExpiryWatchAutomationSummary } from "./queries";
import type { ReminderDashboard, ReminderFilter, ReminderTab } from "./tracking-types";

export type WebReminderDashboard =
  | { error: string }
  | { error: null; data: ReminderDashboard; automation: ExpiryWatchAutomationSummary; utilityRate: number };

/**
 * The web screen's read: the same reminder dashboard Android uses
 * (`getReminderDashboard`), with each row's `avatar_url` replaced by a
 * displayable URL. The stored value is a bare object key for new uploads, which
 * a browser cannot load; Android resolves keys on the device instead, so the
 * shared action is left untouched and the resolution lives here.
 */
export async function loadReminderDashboard(
  branchId: string,
  tab: ReminderTab,
  search: string,
  filter: ReminderFilter,
  page: number,
): Promise<WebReminderDashboard> {
  const result = await getReminderDashboard(branchId, tab, search, filter, page);
  if (result.error || !result.data || !result.automation || result.utilityRate === undefined) {
    return { error: result.error ?? "Couldn't load reminders." };
  }

  const ctx = await getSessionContext(branchId);
  const supabase = await createClient();
  const urls = await getMemberAvatarUrls(
    supabase,
    ctx.organization.id,
    result.data.rows.map((row) => row.avatar_path ?? row.avatar_url),
  );
  const rows = result.data.rows.map((row, index) => ({ ...row, avatar_url: urls[index] }));

  return {
    error: null,
    data: { ...result.data, rows },
    automation: result.automation,
    utilityRate: result.utilityRate,
  };
}
