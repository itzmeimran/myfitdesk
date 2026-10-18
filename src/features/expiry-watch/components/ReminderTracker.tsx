"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { IconButton } from "@/components/IconButton";
import { KpiBand } from "@/components/KpiBand";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { FilterTabs } from "@/components/Tabs";
import { Toggle } from "@/components/Toggle";
import { useToast } from "@/components/Toast";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import {
  CancelIcon,
  ConfirmIcon,
  HistoryIcon,
  NextPageIcon,
  PrevPageIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  WhatsAppIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { setExpiredReminderEnabled, sendExpiryWatchReminder } from "../actions";
import { buildExpiredMessage, buildExpiringMessage, buildExpiryWatchWhatsAppLink } from "../message";
import { actOnReminder, setReminderSchedule } from "../tracking-actions";
import { REMINDER_FILTERS, REMINDER_SCHEDULES, istStamp, scheduleKeyFor, type ReminderScheduleKey } from "../tracking-labels";
import type { ReminderFilter, ReminderTab, TrackedReminder } from "../tracking-types";
import { loadReminderDashboard, type WebReminderDashboard } from "../web-tracking";
import { ReminderTimelineSheet } from "./ReminderTimelineSheet";

const PAGE_SIZE = 20;

type Snapshot = Extract<WebReminderDashboard, { error: null }>;

/**
 * Daily Expiry Watch tracking: one record per reminder stage (for example
 * 3 days, 1 day and the expiry day), each completed on its own. The reads and
 * every write are the same server actions the Android app calls, so the two
 * screens always agree about what has been sent.
 */
export function ReminderTracker({
  branchId,
  gymName,
  role,
  userId,
  initial,
}: {
  branchId: string;
  gymName: string;
  role: "owner" | "staff";
  userId: string;
  initial: Snapshot;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<ReminderTab>("today");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ReminderFilter>("all");
  const [page, setPage] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timelineFor, setTimelineFor] = useState<TrackedReminder | null>(null);
  const [confirming, setConfirming] = useState<TrackedReminder | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);
  const actionLock = useRef(false);
  // What the list on screen was loaded for. The server rendered the first view,
  // so the effect below only fires once these change (and, unlike a "first run"
  // flag, it behaves the same when React runs effects twice in development).
  const shownKey = useRef("today||all|0");

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const result = await loadReminderDashboard(branchId, tab, query, filter, page);
      if (id !== requestId.current) return;
      if (result.error === null) {
        setSnapshot(result);
        setError(null);
      } else {
        setError(result.error);
      }
    } catch {
      if (id === requestId.current) setError("Couldn't load reminders. Please try again.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [branchId, tab, query, filter, page]);

  useEffect(() => {
    const key = `${tab}|${query}|${filter}|${page}`;
    if (key === shownKey.current) return;
    shownKey.current = key;
    void load();
  }, [tab, query, filter, page, load]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, automation, utilityRate } = snapshot;
  const { counts } = data;
  const cloudAvailable = automation.connected && automation.creditBalance >= utilityRate;

  const groups = new Map<string, TrackedReminder[]>();
  for (const row of data.rows) {
    const key = `${row.subscription_id}:${row.expiry_date}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  function changeTab(next: ReminderTab) {
    setTab(next);
    setPage(0);
  }

  /** Opens WhatsApp straight from the click (so the browser doesn't block the
   * tab), then records that it was opened. Nothing is marked sent until the
   * person confirms below. */
  function openManual(row: TrackedReminder) {
    if (!row.phone_e164) return;
    const name = row.member_name.trim() || "there";
    const dateLabel = formatIsoDateForDisplay(row.expiry_date);
    const message =
      row.days_remaining < 0
        ? buildExpiredMessage(name, gymName, dateLabel)
        : buildExpiringMessage(name, gymName, dateLabel, row.days_remaining);
    window.open(buildExpiryWatchWhatsAppLink(row.phone_e164, message), "_blank", "noopener,noreferrer");
    setConfirming(row);
    void actOnReminder(row.id, "opened", row.version).then((result) => {
      if (result.error) toast.error(result.error);
    });
  }

  async function confirmManual() {
    if (!confirming || actionLock.current) return;
    actionLock.current = true;
    setConfirmBusy(true);
    try {
      const result = await actOnReminder(confirming.id, "confirm", confirming.version);
      if (result.error) toast.error(result.error);
      else toast.success("Reminder marked sent.");
    } catch {
      toast.error("Couldn't save this confirmation. Please try again.");
    } finally {
      actionLock.current = false;
      setConfirmBusy(false);
      setConfirming(null);
      void load();
    }
  }

  async function sendCloud(row: TrackedReminder) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(row.id);
    try {
      const result = await sendExpiryWatchReminder(
        row.member_id,
        row.subscription_id,
        row.days_remaining < 0 ? "expired" : "expiring",
        row.id,
      );
      if (result.error) toast.error(result.error);
      else toast.success("WhatsApp accepted the reminder. Delivery will update here.");
    } catch {
      toast.error("Couldn't send this reminder. Please try again.");
    } finally {
      actionLock.current = false;
      setBusyId(null);
      void load();
    }
  }

  async function saveSchedule(key: ReminderScheduleKey) {
    const schedule = REMINDER_SCHEDULES.find((s) => s.value === key);
    if (!schedule || actionLock.current) return;
    actionLock.current = true;
    setSaving(true);
    try {
      const result = await setReminderSchedule([...schedule.offsets]);
      if (result.error) toast.error(result.error);
      else {
        toast.success("Reminder schedule saved.");
        void load();
      }
    } catch {
      toast.error("Couldn't save the schedule. Please try again.");
    } finally {
      actionLock.current = false;
      setSaving(false);
    }
  }

  async function saveExpiredAuto(next: boolean) {
    if (actionLock.current) return;
    actionLock.current = true;
    setSaving(true);
    try {
      const result = await setExpiredReminderEnabled(next);
      if (result.error) toast.error(result.error);
      else {
        toast.success("Automatic reminder setting saved.");
        void load();
      }
    } catch {
      toast.error("Couldn't save this setting. Please try again.");
    } finally {
      actionLock.current = false;
      setSaving(false);
    }
  }

  const tabs: { value: ReminderTab; label: string; count?: number }[] = [
    { value: "today", label: "Today", count: counts.today },
    { value: "pending", label: "Pending", count: counts.pending },
    { value: "contacted", label: "Contacted", count: counts.contacted },
    { value: "history", label: "History", count: counts.history },
    { value: "expired", label: "Expired" },
    { value: "upcoming", label: "Expiring · 7 days" },
  ];
  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const sectionLabel =
    tab === "expired" ? "Expired memberships" : tab === "upcoming" ? "Expiring in the next 7 days" : "Scheduled reminders";

  return (
    <div className="flex flex-col gap-5">
      <KpiBand
        minColumn="120px"
        minColumnMd="140px"
        hero={{ label: "Due today", value: String(counts.today), note: "Reminders scheduled for today" }}
        items={[
          { label: "Sent today", value: String(counts.sentToday), tone: "positive" },
          { label: "Pending today", value: String(counts.pendingToday), tone: counts.pendingToday > 0 ? "accent" : "default" },
          { label: "Missed", value: String(counts.missed), tone: counts.missed > 0 ? "accent" : "default", note: "Past their date, not yet sent" },
        ]}
      />

      <FilterTabs items={tabs} value={tab} onChange={changeTab} ariaLabel="Reminder views" />

      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line px-3 transition-colors focus-within:border-ink">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search member name or phone"
            aria-label="Search reminders"
            className="min-h-[42px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
          />
        </label>
        <div className="flex items-center gap-2.5">
          <Select
            value={filter}
            options={REMINDER_FILTERS}
            onChange={(value) => {
              setFilter(value as ReminderFilter);
              setPage(0);
            }}
            size="compact"
            className="min-w-0 flex-1 md:w-[230px] md:flex-none"
          />
          <IconButton icon={SettingsIcon} label="Reminder settings" onClick={() => setSettingsOpen(true)} />
        </div>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-[1.5px] border-accent/40 px-3 py-2.5">
          <p role="alert" className="text-[12px] text-accent">{error}</p>
          <Button variant="secondary" size="sm" icon={HistoryIcon} onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2" aria-busy={loading}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">{sectionLabel}</span>
          <span className="text-[11px] font-bold text-mute">
            {loading ? "Updating…" : `${data.total} record${data.total === 1 ? "" : "s"}`}
          </span>
        </div>

        {data.rows.length === 0 ? (
          <EmptyState
            title="Nothing here"
            body={tab === "today" ? "No reminders match today's schedule and filters." : "Try another view or filter."}
          />
        ) : (
          <div className={`flex flex-col divide-y-[1.5px] divide-line border-[1.5px] border-line transition-opacity ${loading ? "opacity-60" : ""}`}>
            {[...groups.entries()].map(([key, stages]) => {
              const member = stages[0];
              const days = member.days_remaining;
              return (
                <div key={key} className="flex flex-col gap-3 px-3 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <Link
                      href={`/dashboard/members/${member.member_id}?branch=${branchId}`}
                      aria-label={`Open ${member.member_name.trim() || "member"}'s profile`}
                      className="group flex min-w-0 flex-1 basis-48 items-center gap-3 transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                    >
                      <Avatar url={member.avatar_url} name={member.member_name.trim() || "Unnamed member"} size={40} preview={false} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-bold group-hover:underline group-hover:underline-offset-2">
                          {member.member_name.trim() || "Unnamed member"}
                        </span>
                        <span className="text-[11px] text-mute">
                          {member.plan_name} · {formatIsoDateForDisplay(member.expiry_date)}
                        </span>
                      </span>
                    </Link>
                    <span className="flex flex-col items-start gap-0.5 sm:items-end">
                      <span className={`text-[10.5px] font-bold uppercase tracking-[0.1em] ${days < 0 ? "text-accent" : "text-mute"}`}>
                        {days === 0 ? "Expires today" : days > 0 ? `${days} day${days === 1 ? "" : "s"} left` : `Expired ${-days} day${days === -1 ? "" : "s"} ago`}
                      </span>
                      <span className="text-[11px] text-mute">
                        {member.contact_count} reminder{member.contact_count === 1 ? "" : "s"} sent
                        {member.last_reminder_at ? ` · Last ${istStamp(member.last_reminder_at)}` : ""}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-col gap-2 sm:pl-[52px]">
                    {stages.map((row) => {
                      const actionable =
                        row.case_status === "active" &&
                        row.scheduled_date <= row.local_today &&
                        !row.completed &&
                        !["queued", "accepted"].includes(row.status);
                      const tone = row.completed
                        ? "text-positive"
                        : row.display_status === "Missed" || row.status === "failed"
                          ? "text-accent"
                          : "text-ink";
                      return (
                        <div key={row.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-[1.5px] border-line px-3 py-2.5">
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className={`text-[12.5px] font-bold ${tone}`}>
                              {row.display_status}
                              {row.status === "failed" ? " · Message failed" : ""}
                            </span>
                            <span className="text-[11px] text-mute">Due {formatIsoDateForDisplay(row.scheduled_date)}</span>
                            {row.sent_by_name ? (
                              <span className="text-[11px] text-mute">
                                {row.channel === "manual" ? "Marked" : "Requested"} by {row.sent_by_name}
                                {row.sent_at ? ` · ${istStamp(row.sent_at)}` : ""}
                              </span>
                            ) : null}
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5">
                            {actionable && row.phone_e164 ? (
                              <>
                                <Button variant="secondary" size="sm" icon={WhatsAppIcon} onClick={() => openManual(row)}>
                                  Send
                                </Button>
                                {cloudAvailable ? (
                                  <IconButton
                                    icon={SendIcon}
                                    label={`Send using ${utilityRate} WhatsApp credit${utilityRate === 1 ? "" : "s"}`}
                                    disabled={busyId !== null}
                                    aria-busy={busyId === row.id}
                                    onClick={() => void sendCloud(row)}
                                  />
                                ) : null}
                              </>
                            ) : !row.phone_e164 ? (
                              <span className="text-[11px] text-mute">No phone number</span>
                            ) : null}
                            <Button variant="secondary" size="sm" icon={HistoryIcon} onClick={() => setTimelineFor(row)}>
                              History
                            </Button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {data.total > PAGE_SIZE ? (
        <div className="flex items-center justify-between gap-3">
          <Button variant="secondary" size="sm" icon={PrevPageIcon} disabled={page === 0 || loading} onClick={() => setPage((n) => n - 1)}>
            Previous
          </Button>
          <span className="text-[11px] font-bold text-mute">
            {page + 1} / {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            icon={NextPageIcon}
            iconPosition="end"
            disabled={loading || (page + 1) * PAGE_SIZE >= data.total}
            onClick={() => setPage((n) => n + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}

      <Sheet open={!!confirming} onClose={() => !confirmBusy && setConfirming(null)} eyebrow="Manual WhatsApp" title={confirming?.member_name.trim() || "Reminder"}>
        <div className="flex flex-col gap-4">
          <p className="text-[14px] font-bold">Did you send the reminder to this member?</p>
          <p className="text-[12px] leading-relaxed text-mute">
            Only confirm if you pressed Send in WhatsApp. Reminder due{" "}
            {confirming ? formatIsoDateForDisplay(confirming.scheduled_date) : ""}.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="primary" icon={ConfirmIcon} pending={confirmBusy} pendingLabel="Saving…" onClick={() => void confirmManual()}>
              Yes, mark sent
            </Button>
            <Button variant="secondary" icon={CancelIcon} disabled={confirmBusy} onClick={() => setConfirming(null)}>
              Not sent
            </Button>
          </div>
        </div>
      </Sheet>

      <ReminderTimelineSheet
        key={timelineFor?.member_id ?? "none"}
        reminder={timelineFor}
        branchId={branchId}
        role={role}
        userId={userId}
        onClose={() => setTimelineFor(null)}
        onChanged={() => void load()}
      />

      <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} eyebrow="Retention" title="Reminder settings">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] leading-relaxed text-mute">
            This schedule decides which days staff are reminded to contact a member. Automatic WhatsApp keeps its own
            settings and credit costs.
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Staff reminder schedule</span>
            <Select
              value={scheduleKeyFor(data.offsets)}
              options={REMINDER_SCHEDULES}
              disabled={role !== "owner" || saving}
              onChange={(value) => void saveSchedule(value as ReminderScheduleKey)}
            />
          </div>
          <p className="text-[12px] leading-relaxed text-mute">
            Send opens WhatsApp and asks you to confirm. The cloud button costs {utilityRate} credit
            {utilityRate === 1 ? "" : "s"} per reminder. Automatic WhatsApp is{" "}
            {automation.autoNotificationsEnabled ? "on" : "off"}; balance {automation.creditBalance} credit
            {automation.creditBalance === 1 ? "" : "s"}.
          </p>
          {role === "owner" ? (
            <Toggle
              checked={automation.expiredReminderEnabled}
              onChange={(next) => void saveExpiredAuto(next)}
              disabled={saving || !automation.connected}
              label="Message expired members automatically"
              hint="Uses the existing expiry-day and day-after messages and credit costs."
            />
          ) : (
            <p className="text-[12px] text-mute">Only the gym owner can change reminder settings.</p>
          )}
        </div>
      </Sheet>
    </div>
  );
}
