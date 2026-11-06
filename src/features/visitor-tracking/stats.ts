import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { startOfZonedDayUtcIso, zonedDayIso } from "@/core/dates/timezone";
import { PLATFORM_GYM_ID } from "./constants";

export const DEFAULT_STATS_TIMEZONE = "Asia/Kolkata";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type VisitorStats = {
  gymId: string;
  /** Inclusive calendar days in `timezone`. */
  fromDate: string;
  toDate: string;
  timezone: string;
  visitors: number;
  new_visitors: number;
  returning_visitors: number;
  page_views: number;
};

function validTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns inclusive calendar days in the gym's timezone into the UTC instants
 * the database compares against. A bare date would be read as midnight UTC,
 * which moves 5½ hours of IST traffic into the wrong day. Both days default
 * to "today" in that timezone.
 */
export function resolveStatsWindow(input: {
  fromDate?: string;
  toDate?: string;
  timezone?: string;
  now?: Date;
}) {
  const timezone = input.timezone ?? DEFAULT_STATS_TIMEZONE;
  if (!validTimezone(timezone)) throw new Error("Unknown timezone.");
  const today = zonedDayIso(input.now ?? new Date(), timezone);
  let fromDate = input.fromDate ?? today;
  let toDate = input.toDate ?? fromDate;
  if (!ISO_DATE.test(fromDate) || !ISO_DATE.test(toDate)) throw new Error("Dates must be YYYY-MM-DD.");
  if (fromDate > toDate) [fromDate, toDate] = [toDate, fromDate];
  return {
    timezone,
    fromDate,
    toDate,
    fromIso: startOfZonedDayUtcIso(fromDate, timezone),
    // Exclusive upper bound: local midnight after the last day.
    toIso: startOfZonedDayUtcIso(addDaysToIsoDate(toDate, 1), timezone),
  };
}

/**
 * Visitors, new visitors and page views for one gym over a date range.
 * `supabase` is injected because features/** may not import the service
 * client: pass the service client (server code) or a platform admin's
 * RLS-less caller; visitor_stats() refuses anyone else.
 */
export async function getVisitorStats(
  supabase: SupabaseClient<Database>,
  options: { gymId?: string; fromDate?: string; toDate?: string; timezone?: string; now?: Date } = {},
): Promise<VisitorStats> {
  const gymId = options.gymId ?? PLATFORM_GYM_ID;
  const window = resolveStatsWindow(options);
  const { data, error } = await supabase.rpc("visitor_stats", {
    p_gym: gymId,
    p_from: window.fromIso,
    p_to: window.toIso,
  });
  if (error) throw Object.assign(new Error("Couldn't load visitor stats."), { code: error.code });
  const row = Array.isArray(data) ? data[0] : data;
  const visitors = Number(row?.visitors ?? 0);
  const newVisitors = Number(row?.new_visitors ?? 0);
  return {
    gymId,
    fromDate: window.fromDate,
    toDate: window.toDate,
    timezone: window.timezone,
    visitors,
    new_visitors: newVisitors,
    returning_visitors: Math.max(visitors - newVisitors, 0),
    page_views: Number(row?.page_views ?? 0),
  };
}
