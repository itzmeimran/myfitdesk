"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";
import { TimePicker } from "@/components/TimePicker";
import { Badge } from "@/components/Badge";
import { FilterTabs } from "@/components/Tabs";
import { Button } from "@/components/Button";
import { AsyncButton } from "@/components/AsyncButton";
import { NextIcon, RefreshIcon, WarningIcon } from "@/core/ui/icons";
import { refreshWhatsAppMessageTemplates } from "@/features/whatsapp/template-catalog-actions";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { zonedDayIso } from "@/core/dates/timezone";
import type { BroadcastMember, CommunicationGroup } from "@/features/communications/queries";
import type { LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import {
  previewGroupWhatsAppBroadcast,
  scheduleGroupWhatsAppBroadcast,
  startGroupWhatsAppBroadcast,
  type BroadcastPreviewResult,
} from "@/features/communications/broadcast-actions";
import { drainWhatsAppQueueNow } from "@/app/dashboard/whatsapp/retry-actions";
import {
  formatMoment,
  formatShortMoment,
  formatUpdated,
  humanizeTemplateName,
  pluralize,
  renderTemplateSegments,
  resolveSchedule,
  templateAvailability,
  templateCategoryLabel,
  templateOptionLabel,
  timeZoneChoices,
  timeZoneOffsetLabel,
} from "@/features/communications/broadcast-ui";
import { isReachable } from "./AudienceMemberPicker";
import { BroadcastReviewSheet, type ReviewSummary } from "./BroadcastReviewSheet";
import { WhatsAppPreview } from "./WhatsAppPreview";
import { FieldLabel, INPUT_CLASS } from "./WorkspaceSection";

type Delivery = "now" | "schedule";
type PreviewOk = Extract<BroadcastPreviewResult, { ok: true }>;

/** Template variables MyFitDesk fills in itself, per member — never asked for. */
const AUTO_PARAMETERS = new Set([
  "name",
  "member_name",
  "customer_name",
  "gym",
  "gym_name",
  "to_gym_name",
  "contact_gym_name",
  "branch",
  "branch_name",
]);

/** A named variable that holds a calendar date gets a real date picker — a
 * typed "26 september" is the ambiguous kind of value a member-facing message
 * should never carry. Positional ({{1}}) variables have no name to detect
 * this from, so they stay free text. */
function isDateParameterName(name: string): boolean {
  return /date/i.test(name);
}

function templateKey(template: LiveWhatsAppTemplate): string {
  return JSON.stringify([template.name, template.language]);
}

function parameterLabel(template: LiveWhatsAppTemplate, parameter: string): string {
  if (template.parameterFormat !== "named") return `Variable ${parameter}`;
  return humanizeTemplateName(parameter);
}

/**
 * Section 2 — choose an audience, choose a message, see it, choose when, then
 * review. Nothing is sent from this form: its one primary action opens the
 * review sheet, which is where credits, skipped recipients and the final
 * confirmation live.
 */
export function SendBroadcastSection({
  groups,
  members,
  templates,
  templateError,
  gymName,
  branchName,
  timezone,
  selectedGroupId,
  onSelectGroup,
  onSent,
  quickReminders,
}: {
  groups: CommunicationGroup[];
  members: BroadcastMember[];
  templates: LiveWhatsAppTemplate[];
  templateError: string | null;
  gymName: string;
  branchName: string;
  timezone: string;
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  onSent: (kind: Delivery) => void;
  quickReminders: React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const scheduleErrorId = useId();
  const blockerId = useId();
  const sendingRef = useRef(false);

  // Sendable templates first; the rest stay listed so an owner can see *why*
  // a template they expected isn't available, instead of it silently missing.
  const orderedTemplates = useMemo(
    () =>
      [...templates].sort((a, b) => {
        const rank = (t: LiveWhatsAppTemplate) => (templateAvailability(t).canSend ? 0 : 1);
        return rank(a) - rank(b) || a.name.localeCompare(b.name) || a.language.localeCompare(b.language);
      }),
    [templates],
  );

  const [templateId, setTemplateId] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  // ISO values behind the date pickers; `values` holds the formatted text that
  // is actually sent as the template variable.
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const [delivery, setDelivery] = useState<Delivery>("now");
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("09:00");
  const [scheduleZone, setScheduleZone] = useState(timezone);
  const [checking, setChecking] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [review, setReview] = useState<{ data: PreviewOk; summary: ReviewSummary } | null>(null);
  const [sending, setSending] = useState(false);

  const group = groups.find((g) => g.id === selectedGroupId) ?? null;
  const template = orderedTemplates.find((t) => templateKey(t) === templateId) ?? null;
  const availability = template ? templateAvailability(template) : null;
  const todayIso = zonedDayIso(new Date(), timezone);

  const editableParameters = template
    ? template.parameterFormat === "named"
      ? template.parameterNames.filter((name) => !AUTO_PARAMETERS.has(name))
      : Array.from({ length: template.parameterCount }, (_, index) => String(index + 1))
    : [];

  // Whose details the preview borrows: the first person in the audience who
  // could really receive it, so the greeting reads like a real one.
  const sampleMember = useMemo(() => {
    if (!group) return null;
    const byId = new Map(members.map((m) => [m.id, m]));
    const people = group.memberIds.map((id) => byId.get(id)).filter((m): m is BroadcastMember => Boolean(m));
    return people.find(isReachable) ?? people[0] ?? null;
  }, [group, members]);

  const segments = template
    ? renderTemplateSegments(template, values, {
        memberName: sampleMember?.name ?? "Member",
        gymName,
        branchName,
      })
    : null;

  const scheduleCheck = delivery === "schedule" ? resolveSchedule(scheduleDate, scheduleTime, scheduleZone) : null;
  const scheduleProblem = scheduleCheck && !scheduleCheck.ok && scheduleDate ? scheduleCheck.error : null;

  const missingParameter = editableParameters.find((key) => !values[key]?.trim());

  // The one reason the primary button is unavailable, shown in words.
  const blocker: string | null = !group
    ? "Choose an audience."
    : group.memberCount === 0
      ? "This audience has no members. Edit it to add some."
      : !template
        ? "Choose a message."
        : availability && !availability.canSend
          ? "This message can't be sent right now — see the note above."
          : missingParameter
            ? `Fill in “${template ? parameterLabel(template, missingParameter) : missingParameter}”.`
            : delivery === "schedule" && scheduleCheck && !scheduleCheck.ok
              ? scheduleCheck.error
              : null;

  function resetReviewState() {
    setReviewError(null);
  }

  async function startReview() {
    if (blocker || !group || !template || checking) return;
    setChecking(true);
    setReviewError(null);
    try {
      const result = await previewGroupWhatsAppBroadcast({
        groupId: group.id,
        templateName: template.name,
        language: template.language,
        values,
      });
      if (!result.ok) {
        setReviewError(result.error);
        return;
      }
      setReview({
        data: result,
        summary: {
          audienceName: group.name,
          templateTitle: templateOptionLabel(template, templates),
          mode: delivery,
          scheduledAt: scheduleCheck && scheduleCheck.ok ? scheduleCheck.instant : null,
          timeZone: scheduleZone,
        },
      });
    } catch {
      setReviewError("Couldn't check this broadcast. Check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }

  async function send() {
    if (sendingRef.current || !review || !group || !template) return;
    sendingRef.current = true;
    setSending(true);
    try {
      if (review.summary.mode === "schedule") {
        const instant = review.summary.scheduledAt;
        if (!instant) {
          toast.error("Pick a date and time in the future.");
          return;
        }
        const result = await scheduleGroupWhatsAppBroadcast({
          groupId: group.id,
          templateName: template.name,
          language: template.language,
          values,
          scheduledAt: instant.toISOString(),
          timezone: review.summary.timeZone,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(`Scheduled for ${formatMoment(instant.toISOString(), review.summary.timeZone)}.`);
      } else {
        const result = await startGroupWhatsAppBroadcast({
          groupId: group.id,
          templateName: template.name,
          language: template.language,
          values,
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        // Send this batch now rather than leaving it for the next queue run.
        const drain = await drainWhatsAppQueueNow().catch(() => null);
        toast.success(
          drain && drain.ok && drain.summary.sent > 0 ? `${result.message} ${drain.summary.sent} sent so far.` : result.message,
        );
      }
      const kind = review.summary.mode;
      setReview(null);
      setValues({});
      setDateDrafts({});
      setTemplateId("");
      setScheduleDate("");
      router.refresh();
      onSent(kind);
    } catch {
      toast.error("Couldn't complete the broadcast. Check your connection and try again — nothing was sent twice.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const audienceOptions = groups.map((g) => ({ value: g.id, label: g.name, hint: pluralize(g.memberCount, "member") }));
  const templateOptions = orderedTemplates.map((t) => {
    const status = templateAvailability(t);
    return {
      value: templateKey(t),
      label: templateOptionLabel(t, templates),
      hint: `${templateCategoryLabel(t.category)} · ${status.label}`,
    };
  });
  const zoneOptions = timeZoneChoices(timezone).map((zone) => ({ value: zone, label: zone, hint: timeZoneOffsetLabel(zone) }));

  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="flex min-w-0 flex-col gap-6">
        {/* Audience */}
        <div className="flex flex-col gap-2">
          <FieldLabel>Audience</FieldLabel>
          {groups.length === 0 ? (
            <p className="border-[1.5px] border-line px-3 py-3 text-[12px] text-mute">
              You don&apos;t have an audience yet. Create one above, then come back to send it a message.
            </p>
          ) : (
            <>
              <Select
                aria-label="Audience"
                value={selectedGroupId}
                onChange={(next) => {
                  onSelectGroup(next);
                  resetReviewState();
                }}
                options={audienceOptions}
                placeholder="Choose an audience"
              />
              {group ? (
                <p className="text-[11.5px] text-mute">
                  {pluralize(group.memberCount, "member")} · {formatUpdated(group.updatedAt, timezone)}
                </p>
              ) : null}
            </>
          )}
          {quickReminders}
        </div>

        {/* Message */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel>Message</FieldLabel>
            <AsyncButton variant="text" size="sm" icon={RefreshIcon} pendingLabel="Refreshing messages…"
              onClick={async () => {
                try {
                  const result = await refreshWhatsAppMessageTemplates();
                  if (result.error) { toast.error(result.error); return; }
                  resetReviewState();
                } catch {
                  toast.error("We couldn't refresh your messages. Try again shortly.");
                }
              }}>
              Refresh messages
            </AsyncButton>
          </div>
          {templateError ? (
            <div role="alert" className="flex gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5 text-[12px] text-accent">
              <WarningIcon size={ICON_SIZE.nav} aria-hidden className="mt-px flex-shrink-0" />
              <span>
                We couldn&apos;t load your WhatsApp messages. {templateError}{" "}
                <a href="/dashboard/whatsapp?tab=bulk" className="font-bold underline">
                  Try again
                </a>
              </span>
            </div>
          ) : templates.length === 0 ? (
            <p className="border-[1.5px] border-line px-3 py-3 text-[12px] text-mute">
              No WhatsApp message templates were found. Create and get one approved in WhatsApp Manager, then choose Refresh messages.
            </p>
          ) : (
            <>
              <Select
                aria-label="Message template"
                value={templateId}
                onChange={(next) => {
                  setTemplateId(next);
                  setValues({});
                  setDateDrafts({});
                  resetReviewState();
                }}
                options={templateOptions}
                placeholder="Choose a message"
              />
              {template && availability ? (
                <div className="flex flex-col gap-1.5">
                  <p className="flex flex-wrap items-center gap-2 text-[11.5px] text-mute">
                    <Badge tone={availability.tone}>{availability.label}</Badge>
                    <span>{templateCategoryLabel(template.category)} message</span>
                  </p>
                  {availability.reason ? (
                    <p role="note" className="text-[12px] leading-relaxed text-accent">
                      {availability.reason}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Variables the owner has to supply */}
        {template && availability?.canSend && editableParameters.length > 0 ? (
          <div className="flex flex-col gap-4">
            {editableParameters.map((parameter) => {
              const isDate = template.parameterFormat === "named" && isDateParameterName(parameter);
              const label = parameterLabel(template, parameter);
              const inputId = `${blockerId}-${parameter}`;
              return (
                <div key={parameter} className="flex flex-col gap-2">
                  <FieldLabel htmlFor={isDate ? undefined : inputId}>{label}</FieldLabel>
                  {isDate ? (
                    <DatePicker
                      ariaLabel={label}
                      value={dateDrafts[parameter] ?? ""}
                      today={todayIso}
                      min={todayIso}
                      placeholder="Choose a date"
                      onChange={(iso) => {
                        setDateDrafts((current) => ({ ...current, [parameter]: iso }));
                        setValues((current) => ({ ...current, [parameter]: iso ? formatIsoDateForDisplay(iso) : "" }));
                        resetReviewState();
                      }}
                    />
                  ) : (
                    <input
                      id={inputId}
                      value={values[parameter] ?? ""}
                      onChange={(event) => {
                        setValues((current) => ({ ...current, [parameter]: event.target.value }));
                        resetReviewState();
                      }}
                      maxLength={200}
                      autoComplete="off"
                      className={INPUT_CLASS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Preview — inline on small screens, sticky beside the form on large */}
        <div className="lg:hidden">
          <WhatsAppPreview segments={segments} asMember={sampleMember?.name} />
        </div>

        {/* Delivery */}
        <div className="flex flex-col gap-3">
          <FieldLabel>Delivery</FieldLabel>
          <FilterTabs<Delivery>
            ariaLabel="When to send"
            value={delivery}
            onChange={(next) => {
              setDelivery(next);
              resetReviewState();
            }}
            items={[
              { value: "now", label: "Send now" },
              { value: "schedule", label: "Schedule" },
            ]}
            className="max-w-sm"
          />
          {delivery === "schedule" ? (
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <FieldLabel>Date</FieldLabel>
                <DatePicker
                  ariaLabel="Send date"
                  value={scheduleDate}
                  today={todayIso}
                  min={todayIso}
                  placeholder="Choose a date"
                  onChange={(iso) => {
                    setScheduleDate(iso);
                    resetReviewState();
                  }}
                />
              </div>
              <div className="flex flex-col gap-2">
                <FieldLabel>Time</FieldLabel>
                <TimePicker
                  ariaLabel="Send time"
                  value={scheduleTime}
                  onChange={(time) => {
                    setScheduleTime(time);
                    resetReviewState();
                  }}
                />
              </div>
              <div className="flex flex-col gap-2 sm:col-span-2">
                <FieldLabel>Timezone</FieldLabel>
                <Select
                  aria-label="Timezone"
                  value={scheduleZone}
                  onChange={(zone) => {
                    setScheduleZone(zone);
                    resetReviewState();
                  }}
                  options={zoneOptions}
                />
              </div>
              <p id={scheduleErrorId} className="text-[11.5px] sm:col-span-2" role={scheduleProblem ? "alert" : undefined}>
                {scheduleProblem ? (
                  <span className="font-medium text-accent">{scheduleProblem}</span>
                ) : scheduleCheck?.ok ? (
                  <span className="text-mute">
                    Will send <strong className="text-ink">{formatMoment(scheduleCheck.instant.toISOString(), scheduleZone)}</strong>{" "}
                    ({scheduleZone}). Members and credits are checked again at that time.
                  </span>
                ) : (
                  <span className="text-mute">Pick a date and time. Members and credits are checked again when it sends.</span>
                )}
              </p>
            </div>
          ) : null}
        </div>

        {/* Review */}
        <div className="flex flex-col items-start gap-2.5">
          <Button
            variant="primary"
            icon={NextIcon}
            onClick={startReview}
            disabled={Boolean(blocker)}
            pending={checking}
            pendingLabel="Checking…"
            aria-describedby={blocker ? blockerId : undefined}
            className="w-full sm:w-auto sm:min-w-[200px]"
          >
            Review broadcast
          </Button>
          {blocker ? (
            <p id={blockerId} className="text-[11.5px] text-mute">
              {blocker}
            </p>
          ) : null}
          {reviewError ? (
            <p role="alert" className="max-w-xl border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium leading-relaxed text-accent">
              {reviewError}
            </p>
          ) : null}
        </div>
      </div>

      <aside className="hidden min-w-0 lg:block">
        <div className="sticky top-16">
          <WhatsAppPreview segments={segments} asMember={sampleMember?.name} />
        </div>
      </aside>

      {review ? (
        <BroadcastReviewSheet
          open
          onClose={() => (sending ? undefined : setReview(null))}
          data={review.data}
          summary={review.summary}
          sending={sending}
          onSend={send}
          ctaTime={review.summary.scheduledAt ? formatShortMoment(review.summary.scheduledAt, review.summary.timeZone) : null}
        />
      ) : null}
    </div>
  );
}
