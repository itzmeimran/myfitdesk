"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { ArchiveIcon, CalendarIcon, EditIcon, MoreIcon, MembersIcon, RefreshIcon } from "@/core/ui/icons";
import { actOnReminder, getReminderTimeline } from "../tracking-actions";
import { istStamp, timelineLabel } from "../tracking-labels";
import type { ReminderTimeline, TrackedReminder } from "../tracking-types";

/**
 * A member's reminder history, plus the few corrections that belong next to it:
 * follow up tomorrow (anyone), correct a manual "sent" (its sender or the
 * owner), close the reminder (owner). The database enforces each of those rules
 * again, so hiding a button here is only presentation.
 */
export function ReminderTimelineSheet({
  reminder,
  branchId,
  role,
  userId,
  onClose,
  onChanged,
}: {
  reminder: TrackedReminder | null;
  branchId: string;
  role: "owner" | "staff";
  userId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [timeline, setTimeline] = useState<ReminderTimeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const generation = useRef(0);
  const actLock = useRef(false);

  const memberId = reminder?.member_id ?? null;

  const load = useCallback(
    async (next: number) => {
      if (!memberId) return;
      const request = ++generation.current;
      try {
        const result = await getReminderTimeline(memberId, next);
        if (generation.current !== request) return;
        if (result.error || !result.data) {
          setError(result.error ?? "Couldn't load history.");
          return;
        }
        const incoming = result.data;
        setTimeline((current) => ({
          rows: next === 0 ? incoming.rows : [...(current?.rows ?? []), ...incoming.rows],
          total: incoming.total,
        }));
        setPage(next);
      } catch {
        if (generation.current === request) setError("Couldn't load history. Try again.");
      } finally {
        if (generation.current === request) setLoading(false);
      }
    },
    [memberId],
  );

  const fetchMore = useCallback(
    (next: number) => {
      setLoading(true);
      setError(null);
      void load(next);
    },
    [load],
  );

  // The parent keys this component by member, so state is already fresh here
  // (and `loading` starts true for the first page).
  useEffect(() => {
    const counter = generation;
    // Every state update inside `load` happens after the awaited request, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (memberId) void load(0);
    return () => {
      counter.current++;
    };
  }, [memberId, load]);

  async function change(action: "correct" | "archive" | "follow_up") {
    if (!reminder || actLock.current) return;
    actLock.current = true;
    setActing(action);
    try {
      const result = await actOnReminder(
        reminder.id,
        action,
        reminder.version,
        note,
        action === "follow_up" ? new Date(Date.now() + 86_400_000).toISOString() : null,
      );
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(
          action === "correct"
            ? "Confirmation corrected."
            : action === "archive"
              ? "Reminder closed."
              : "Follow-up set for tomorrow.",
        );
      }
      onChanged();
      onClose();
    } catch {
      toast.error("Couldn't update the reminder. Please try again.");
    } finally {
      actLock.current = false;
      setActing(null);
    }
  }

  const canCorrect = reminder?.status === "manual_sent" && (role === "owner" || reminder.sent_by === userId);
  const noteReady = note.trim().length >= 3;

  return (
    <Sheet open={!!reminder} onClose={onClose} eyebrow="Reminder history" title={reminder?.member_name.trim() || "Member"}>
      {reminder ? (
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-mute">
            {reminder.plan_name} · Expires {formatIsoDateForDisplay(reminder.expiry_date)}
          </p>
          <Button
            variant="secondary"
            size="sm"
            icon={MembersIcon}
            href={`/dashboard/members/${reminder.member_id}?branch=${branchId}`}
            className="self-start"
          >
            Open member profile
          </Button>

          {error ? (
            <div className="flex flex-col items-start gap-2 border-[1.5px] border-accent/40 px-3 py-2.5">
              <p role="alert" className="text-[12px] text-accent">{error}</p>
              <Button variant="secondary" size="sm" icon={RefreshIcon} onClick={() => fetchMore(0)}>
                Try again
              </Button>
            </div>
          ) : null}

          {!timeline && !error ? <p className="text-[12px] text-mute">Loading history…</p> : null}

          {timeline && timeline.rows.length === 0 ? (
            <p className="text-[12px] text-mute">No reminder activity yet.</p>
          ) : null}

          {timeline && timeline.rows.length > 0 ? (
            <ol className="flex flex-col gap-3">
              {timeline.rows.map((event) => (
                <li key={`${event.id}-${event.event_type}-${event.created_at}`} className="flex flex-col gap-0.5 border-l-2 border-line pl-3">
                  <span className="text-[11px] text-mute">
                    {istStamp(event.created_at)} · Due {formatIsoDateForDisplay(event.scheduled_date)}
                  </span>
                  <span className="text-[13px] font-bold">{timelineLabel(event)}</span>
                  {event.note ? <span className="text-[12px] text-mute">{event.note}</span> : null}
                </li>
              ))}
            </ol>
          ) : null}

          {timeline && timeline.rows.length < timeline.total ? (
            <Button
              variant="secondary"
              size="sm"
              icon={MoreIcon}
              pending={loading}
              onClick={() => fetchMore(page + 1)}
              className="self-start"
            >
              More history
            </Button>
          ) : null}

          {reminder.case_status === "active" ? (
            <div className="flex flex-col gap-3 border-t-[1.5px] border-line pt-4">
              {!reminder.completed ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={CalendarIcon}
                  pending={acting === "follow_up"}
                  disabled={acting !== null}
                  onClick={() => void change("follow_up")}
                  className="self-start"
                >
                  Follow up tomorrow
                </Button>
              ) : null}

              {canCorrect || role === "owner" ? (
                <>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                      Reason for correcting or closing
                    </span>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      maxLength={500}
                      placeholder="At least 3 characters"
                      className="min-h-[42px] w-full border-[1.5px] border-line bg-transparent px-3 text-[13px] outline-none transition-colors placeholder:text-mute focus:border-ink"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {canCorrect ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={EditIcon}
                        disabled={!noteReady || acting !== null}
                        pending={acting === "correct"}
                        onClick={() => void change("correct")}
                      >
                        Correct marked sent
                      </Button>
                    ) : null}
                    {role === "owner" ? (
                      <Button
                        variant="danger"
                        size="sm"
                        icon={ArchiveIcon}
                        disabled={!noteReady || acting !== null}
                        pending={acting === "archive"}
                        onClick={() => void change("archive")}
                      >
                        Close this reminder
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
