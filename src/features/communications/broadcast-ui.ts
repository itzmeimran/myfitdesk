import type { LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import { valueForBroadcastParameter } from "@/features/communications/broadcast-template";
import { zonedDateTimeToUtc, zonedDayIso } from "@/core/dates/timezone";

/**
 * Pure presentation logic for the WhatsApp Broadcast workspace — kept out of
 * the components so the rules (what counts as a valid audience name, which
 * templates may be sent and why not, how a scheduled time resolves to an
 * instant, how a message previews) are written once and unit-tested.
 * Nothing here talks to the network or the database.
 */

/** From this many recipients up, sending asks for an explicit extra confirm. */
export const LARGE_BROADCAST_THRESHOLD = 100;

// ───────────────────────── audience names ─────────────────────────

export function normalizeAudienceName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** `null` when the name is usable. `existing` is the saved audiences on this
 * branch; `ignoreId` skips the audience currently being edited. */
export function validateAudienceName(
  raw: string,
  existing: readonly { id: string; name: string }[],
  ignoreId?: string | null,
): string | null {
  const name = normalizeAudienceName(raw);
  if (!name) return "Give this audience a name.";
  if (name.length < 2) return "Use at least 2 characters.";
  if (name.length > 80) return "Keep the name under 80 characters.";
  if (!/[\p{L}\p{N}]/u.test(name)) return "Include at least one letter or number.";
  const clash = existing.some((a) => a.id !== ignoreId && normalizeAudienceName(a.name).toLowerCase() === name.toLowerCase());
  if (clash) return "You already have an audience with this name.";
  return null;
}

// ───────────────────────── templates ─────────────────────────

/** "membership_expiry_reminder" → "Membership expiry reminder". Meta template
 * names are snake_case identifiers; an owner should never have to read one. */
export function humanizeTemplateName(name: string): string {
  const spaced = name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!spaced) return name;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const CATEGORY_LABEL = { utility: "Utility", marketing: "Marketing", authentication: "Authentication" } as const;

export function templateCategoryLabel(category: LiveWhatsAppTemplate["category"]): string {
  return CATEGORY_LABEL[category];
}

/** "en_US" → "English (US)". Falls back to the raw code if Intl can't name it. */
export function languageLabel(code: string): string {
  try {
    const [language, region] = code.replace("-", "_").split("_");
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(language);
    if (!name) return code;
    return region ? `${name} (${region.toUpperCase()})` : name;
  } catch {
    return code;
  }
}

export type TemplateTone = "success" | "warning" | "danger" | "neutral";

export type TemplateAvailability = {
  label: string;
  tone: TemplateTone;
  canSend: boolean;
  /** Plain-language explanation shown when the template can't be sent. */
  reason: string | null;
};

export function templateAvailability(template: Pick<LiveWhatsAppTemplate, "status" | "sendableByMyFitDesk">): TemplateAvailability {
  const status = template.status.toUpperCase();
  if (status === "APPROVED") {
    return template.sendableByMyFitDesk
      ? { label: "Approved", tone: "success", canSend: true, reason: null }
      : {
          label: "Approved",
          tone: "warning",
          canSend: false,
          reason:
            "This template is approved, but it uses an image, video, document or a button variable that broadcasts can't fill in yet.",
        };
  }
  if (status === "PENDING" || status === "IN_APPEAL") {
    return { label: "Pending", tone: "warning", canSend: false, reason: "WhatsApp is still reviewing this template. You can send it once it's approved." };
  }
  if (status === "PAUSED") {
    return { label: "Paused", tone: "danger", canSend: false, reason: "WhatsApp paused this template, usually because of low quality feedback. It can't be sent until it's unpaused in WhatsApp Manager." };
  }
  if (status === "REJECTED") {
    return { label: "Rejected", tone: "danger", canSend: false, reason: "WhatsApp rejected this template. Edit and resubmit it in WhatsApp Manager." };
  }
  if (status === "DISABLED") {
    return { label: "Disabled", tone: "danger", canSend: false, reason: "WhatsApp disabled this template, so it can't be sent." };
  }
  return { label: humanizeTemplateName(status.toLowerCase()), tone: "neutral", canSend: false, reason: "This template isn't available to send right now." };
}

/** One option per template; the language is only spelled out when the same
 * template exists in more than one language, otherwise it's noise. */
export function templateOptionLabel(template: LiveWhatsAppTemplate, all: readonly LiveWhatsAppTemplate[]): string {
  const base = humanizeTemplateName(template.name);
  const siblings = all.filter((t) => t.name === template.name).length;
  return siblings > 1 ? `${base} · ${languageLabel(template.language)}` : base;
}

// ───────────────────────── preview ─────────────────────────

export type PreviewSegment = { kind: "text" | "value" | "missing"; text: string };

const PLACEHOLDER = /{{\s*([^{}\s]+)\s*}}/g;

/** The template body split into plain text and filled / still-empty
 * variables, so the preview can show exactly what a member would read and
 * flag what the owner hasn't filled in yet. */
export function renderTemplateSegments(
  template: Pick<LiveWhatsAppTemplate, "body" | "parameterFormat">,
  supplied: Record<string, string>,
  context: { memberName: string; gymName: string; branchName: string },
): PreviewSegment[] {
  const segments: PreviewSegment[] = [];
  let cursor = 0;
  for (const match of template.body.matchAll(PLACEHOLDER)) {
    const index = match.index ?? 0;
    if (index > cursor) segments.push({ kind: "text", text: template.body.slice(cursor, index) });
    const key = match[1];
    const value =
      template.parameterFormat === "named" ? valueForBroadcastParameter(key, supplied, context) : supplied[key]?.trim() || null;
    segments.push(
      value
        ? { kind: "value", text: value }
        : { kind: "missing", text: template.parameterFormat === "named" ? key.replaceAll("_", " ") : `variable ${key}` },
    );
    cursor = index + match[0].length;
  }
  if (cursor < template.body.length) segments.push({ kind: "text", text: template.body.slice(cursor) });
  return segments;
}

// ───────────────────────── scheduling ─────────────────────────

export type ScheduleCheck = { ok: true; instant: Date } | { ok: false; error: string };

/** Resolves the picked date, time and timezone to the UTC instant the server
 * stores, and rejects anything the server would (past, or over a year out). */
export function resolveSchedule(
  dateIso: string,
  time: string,
  timeZone: string,
  now: Date = new Date(),
): ScheduleCheck {
  if (!dateIso) return { ok: false, error: "Choose a date." };
  if (!/^\d{2}:\d{2}$/.test(time)) return { ok: false, error: "Choose a time." };
  const instant = zonedDateTimeToUtc(dateIso, time, timeZone);
  if (Number.isNaN(instant.getTime())) return { ok: false, error: "That date and time isn't valid." };
  // A one-minute cushion: a broadcast "for now" would be claimed by the
  // scheduler almost immediately anyway, and Send now exists for that.
  if (instant.getTime() <= now.getTime() + 60_000) return { ok: false, error: "Pick a time in the future." };
  if (instant.getTime() > now.getTime() + 366 * 24 * 60 * 60 * 1000) return { ok: false, error: "Schedule within the next year." };
  return { ok: true, instant };
}

// ───────────────────────── formatting ─────────────────────────

function dayDiff(aIso: string, bIso: string): number {
  const a = Date.parse(`${aIso}T00:00:00Z`);
  const b = Date.parse(`${bIso}T00:00:00Z`);
  return Math.round((a - b) / 86_400_000);
}

function shortDate(iso: string, withYear: boolean): string {
  const [year, month, day] = iso.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(Date.UTC(year, month - 1, 1)).slice(0, 3);
  return withYear ? `${day} ${monthName} ${year}` : `${day} ${monthName}`;
}

function clockTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hour12: true }).format(instant);
}

/** "Tomorrow · 09:00 AM", "Today · 07:00 PM", "30 Sep 2026 · 06:30 PM", in the
 * zone the campaign was scheduled in. */
export function formatMoment(iso: string, timeZone: string, now: Date = new Date()): string {
  const instant = new Date(iso);
  const day = zonedDayIso(instant, timeZone);
  const diff = dayDiff(day, zonedDayIso(now, timeZone));
  const label = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : shortDate(day, true);
  return `${label} · ${clockTime(instant, timeZone)}`;
}

/** "2 Oct · 09:00 AM" — the compact form used on a button label. */
export function formatShortMoment(instant: Date, timeZone: string): string {
  return `${shortDate(zonedDayIso(instant, timeZone), false)} · ${clockTime(instant, timeZone)}`;
}

/** "GMT+5:30" for the zone at `now`, shown beside a timezone name. */
export function timeZoneOffsetLabel(timeZone: string, now: Date = new Date()): string {
  try {
    return (
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((p) => p.type === "timeZoneName")?.value ?? ""
    );
  } catch {
    return "";
  }
}

/** The gym's own zone first, then the handful a gym owner could plausibly
 * mean, without repeating the gym's. */
export function timeZoneChoices(gymTimeZone: string): string[] {
  const common = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Riyadh", "Europe/London", "America/New_York", "UTC"];
  return [gymTimeZone, ...common.filter((zone) => zone !== gymTimeZone)];
}

/** "Updated today" / "Updated yesterday" / "Updated Sep 29". */
export function formatUpdated(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = zonedDayIso(new Date(iso), timeZone);
  const today = zonedDayIso(now, timeZone);
  const diff = dayDiff(today, day);
  if (diff <= 0) return "Updated today";
  if (diff === 1) return "Updated yesterday";
  return `Updated ${shortDate(day, day.slice(0, 4) !== today.slice(0, 4))}`;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count.toLocaleString("en-IN")} ${count === 1 ? singular : plural}`;
}

export type SkipReasons = { optedOut: number; noNumber: number; inactive: number };

/** Only the reasons that actually apply, in the order an owner can act on them. */
export function describeSkipReasons(reasons: SkipReasons): string[] {
  const lines: string[] = [];
  if (reasons.optedOut > 0) lines.push(`${reasons.optedOut.toLocaleString("en-IN")} opted out of WhatsApp`);
  if (reasons.noNumber > 0) lines.push(`${reasons.noNumber.toLocaleString("en-IN")} without a mobile number`);
  if (reasons.inactive > 0) lines.push(`${reasons.inactive.toLocaleString("en-IN")} no longer active members`);
  return lines;
}
