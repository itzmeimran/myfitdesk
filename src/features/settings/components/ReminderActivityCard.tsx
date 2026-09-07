import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import type { ReminderDispatchFailure } from "@/features/settings/queries";

const KIND_LABEL: Record<ReminderDispatchFailure["kind"], string> = {
  membership_renewal_reminder: "Renewal reminder",
  membership_expired: "Expiry notice",
};

/**
 * The owner-visible half of audit finding M-11: before this, a reminder job
 * that had stopped running — or that was failing on every send — left no
 * trace anywhere an owner could look. Individual failures went to
 * `email_log`, which has no screen at all.
 *
 * Two things are shown, and only real ones: when the job last ran for this
 * gym (`notification_preferences.reminders_last_run_at`, stamped on every
 * run whether or not it had anything to send), and the most recent sends
 * that actually failed, with the error the mail server gave. Nothing is
 * estimated, and there is no "next run" prediction — the schedule lives in
 * vercel.json, not in the database, so a countdown here would be a guess.
 *
 * A Server Component: this is read-only, and there is nothing here for a
 * client bundle to do.
 */
export function ReminderActivityCard({
  remindersEnabled,
  lastRunAt,
  failures,
  timeZone,
}: {
  remindersEnabled: boolean;
  lastRunAt: string | null;
  failures: ReminderDispatchFailure[];
  timeZone: string;
}) {
  // Nothing to report on a gym that has never switched reminders on and has
  // never had one fail — an empty card would just be noise on the page.
  if (!remindersEnabled && !lastRunAt && failures.length === 0) return null;

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Reminder activity
      </span>

      <div className="flex flex-col gap-0.5">
        <span className="text-[12.5px] font-bold">
          {lastRunAt ? `Last ran ${formatDateTime(lastRunAt, timeZone)}` : "Has never run for this gym"}
        </span>
        <span className="text-[11.5px] leading-relaxed text-mute">
          {lastRunAt
            ? "Reminders are checked once a day. A date that stops moving means the job itself has stopped."
            : remindersEnabled
              ? "Reminders are switched on but the daily job has not reached this gym yet. If this does not change by tomorrow, the scheduled job is not running."
              : "Switch renewal reminders on above to start the daily check."}
        </span>
      </div>

      {failures.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-accent">
            Recent failures
          </span>
          {failures.map((failure) => (
            <div key={failure.id} className="flex flex-col gap-0.5 border-[1.5px] border-line px-3 py-2">
              <span className="text-[12px] font-bold">
                {KIND_LABEL[failure.kind]} · {formatIsoDateForDisplay(failure.dueDate)}
              </span>
              <span className="text-[11px] text-mute">{failure.recipient ?? "No email on file"}</span>
              {failure.errorMessage ? (
                <span className="text-[11px] leading-relaxed text-accent">{failure.errorMessage}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** In the gym's own timezone, not the server's — the same rule the rest of
 * this app follows for every date it shows an owner. */
function formatDateTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return formatIsoDateForDisplay(iso.slice(0, 10));
  }
}
