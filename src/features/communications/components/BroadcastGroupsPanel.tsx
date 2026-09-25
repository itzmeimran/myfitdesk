"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Select } from "@/components/Select";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import type { BroadcastMember, CommunicationGroup } from "@/features/communications/queries";
import type { LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import {
  createCommunicationGroup,
  deleteCommunicationGroup,
  previewGroupWhatsAppBroadcast,
  startGroupWhatsAppBroadcast,
  scheduleGroupWhatsAppBroadcast,
} from "@/features/communications/broadcast-actions";
import { drainWhatsAppQueueNow } from "@/app/dashboard/whatsapp/retry-actions";

/** A named Meta template parameter whose value is a calendar date (e.g.
 * "closed_date", "open_date", "start_date") gets a real date picker instead
 * of a free-text field — a typed date like "26 september" is exactly the
 * kind of inconsistent, ambiguous value a member-facing WhatsApp message
 * should never carry. Positional (unnamed, {{1}}/{{2}}/…) parameters have no
 * name to detect this from, so they stay free text. */
function isDateParameterName(name: string): boolean {
  return /date/i.test(name);
}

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

export function BroadcastGroupsPanel({
  groups,
  members,
  templates,
  templateError,
}: {
  groups: CommunicationGroup[];
  members: BroadcastMember[];
  templates: LiveWhatsAppTemplate[];
  templateError: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [groupName, setGroupName] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [templateIdentity, setTemplateIdentity] = useState(
    templates[0] ? JSON.stringify([templates[0].name, templates[0].language]) : "",
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [sendMode, setSendMode] = useState<"now" | "schedule">("now");
  const [scheduledAtLocal, setScheduledAtLocal] = useState("");
  // ISO ("YYYY-MM-DD") values backing the calendar inputs for date-shaped
  // parameters — kept separate from `values`, which holds the formatted
  // "27 Sep 2026" text actually sent to Meta as the template variable.
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{
    groupName: string;
    eligible: number;
    skipped: number;
    rate: number;
    requiredCredits: number;
    availableCredits: number;
  } | null>(null);

  const filteredMembers = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    if (!query) return members;
    return members.filter((member) => member.name.toLowerCase().includes(query) || member.phone?.includes(query));
  }, [memberSearch, members]);
  const selectedTemplate = templates.find(
    (template) => JSON.stringify([template.name, template.language]) === templateIdentity,
  );
  const editableParameters = selectedTemplate
    ? selectedTemplate.parameterFormat === "named"
      ? selectedTemplate.parameterNames.filter((name) => !AUTO_PARAMETERS.has(name))
      : Array.from({ length: selectedTemplate.parameterCount }, (_, index) => String(index + 1))
    : [];

  function createGroup() {
    startTransition(async () => {
      const result = await createCommunicationGroup({ name: groupName, memberIds: selectedMembers });
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      setGroupName("");
      setSelectedMembers([]);
      router.refresh();
    });
  }

  function removeGroup(id: string) {
    startTransition(async () => {
      const result = await deleteCommunicationGroup(id);
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      if (groupId === id) setGroupId("");
      router.refresh();
    });
  }

  function sendBroadcast() {
    if (!selectedTemplate) return;
    startTransition(async () => {
      const result = await startGroupWhatsAppBroadcast({
        groupId,
        templateName: selectedTemplate.name,
        language: selectedTemplate.language,
        values,
      });
      if (!result.ok) return toast.error(result.error);
      // Send this batch right away rather than leaving it queued for the
      // once-daily cron — that's what let the run sit 'running' for hours
      // and block the next broadcast on bulk_communication_runs_one_active.
      const drain = await drainWhatsAppQueueNow();
      if (drain.ok && drain.summary.sent > 0) {
        toast.success(`${result.message} Sent ${drain.summary.sent} so far.`);
      } else {
        toast.success(result.message);
      }
      setPreview(null);
      router.refresh();
    });
  }

  function scheduleBroadcast() {
    if (!selectedTemplate || !scheduledAtLocal) return;
    const scheduledAt = new Date(scheduledAtLocal);
    if (Number.isNaN(scheduledAt.getTime())) return toast.error("Pick a valid date and time.");
    startTransition(async () => {
      const result = await scheduleGroupWhatsAppBroadcast({
        groupId,
        templateName: selectedTemplate.name,
        language: selectedTemplate.language,
        values,
        scheduledAt: scheduledAt.toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      setPreview(null);
      setScheduledAtLocal("");
      router.refresh();
    });
  }

  function reviewBroadcast() {
    if (!selectedTemplate) return;
    startTransition(async () => {
      const result = await previewGroupWhatsAppBroadcast({
        groupId,
        templateName: selectedTemplate.name,
        language: selectedTemplate.language,
        values,
      });
      if (!result.ok) return toast.error(result.error);
      setPreview(result);
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <div>
          <h2 className="font-display text-[16px]">Saved audiences</h2>
          <p className="text-[11px] text-mute">Create a reusable branch group. Opt-outs are enforced again at send time.</p>
        </div>
        <input
          value={groupName}
          onChange={(event) => setGroupName(event.target.value)}
          placeholder="Group name — e.g. Zumba morning batch"
          maxLength={80}
          className="min-h-[42px] border-[1.5px] border-line bg-paper px-3 text-[12px] outline-none focus:border-ink"
        />
        <input
          value={memberSearch}
          onChange={(event) => setMemberSearch(event.target.value)}
          placeholder="Search members"
          className="min-h-[40px] border-[1.5px] border-line bg-paper px-3 text-[11.5px] outline-none focus:border-ink"
        />
        <div className="max-h-56 overflow-y-auto border-[1.5px] border-line">
          {filteredMembers.map((member) => {
            const checked = selectedMembers.includes(member.id);
            return (
              <label key={member.id} className="flex cursor-pointer items-center gap-2 border-b border-line px-2.5 py-2 last:border-b-0">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelectedMembers((current) =>
                      checked ? current.filter((id) => id !== member.id) : [...current, member.id],
                    )
                  }
                />
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold">{member.name}</span>
                <span className="text-[10px] text-mute">{member.phone ?? "No phone"}</span>
              </label>
            );
          })}
        </div>
        <button
          type="button"
          disabled={pending || !groupName.trim() || selectedMembers.length === 0}
          onClick={createGroup}
          className="min-h-[42px] bg-ink px-3 text-[12px] font-bold text-paper disabled:opacity-40"
        >
          {pending ? "Working…" : `Create group with ${selectedMembers.length} member${selectedMembers.length === 1 ? "" : "s"}`}
        </button>

        {groups.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            {groups.map((group) => (
              <div key={group.id} className="flex items-center gap-2 border-[1.5px] border-line px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11.5px] font-bold">{group.name}</p>
                  <p className="text-[10px] text-mute">{group.memberCount} members</p>
                </div>
                <button type="button" onClick={() => removeGroup(group.id)} disabled={pending} className="text-[10px] font-bold text-accent">
                  Delete
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <div>
          <h2 className="font-display text-[16px]">Send a broadcast</h2>
          <p className="text-[11px] text-mute">One private Meta template message per eligible group member.</p>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Audience</span>
          <Select
            value={groupId}
            onChange={(next) => { setGroupId(next); setPreview(null); }}
            options={groups.map((group) => ({ value: group.id, label: `${group.name} · ${group.memberCount}` }))}
            placeholder="Select a saved audience"
            aria-label="Audience"
          />
        </label>
        {templateError ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[11px] text-accent">
            Live Meta templates could not be loaded: {templateError}
          </p>
        ) : templates.length === 0 ? (
          <p className="border-[1.5px] border-line px-3 py-2 text-[11px] text-mute">
            Meta returned no approved text-only templates that this broadcast composer can send.
          </p>
        ) : null}
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Approved Meta template</span>
          <Select
            value={templateIdentity}
            onChange={(next) => { setTemplateIdentity(next); setValues({}); setDateDrafts({}); setPreview(null); }}
            options={templates.map((template) => ({
              value: JSON.stringify([template.name, template.language]),
              label: `${template.name} · ${template.language} · ${template.category}`,
            }))}
            placeholder="Select a template"
            aria-label="Approved Meta template"
          />
        </label>

        {selectedTemplate ? (
          <div className="whitespace-pre-wrap border-[1.5px] border-line bg-sand/30 p-3 text-[11.5px] text-mute2">
            {selectedTemplate.body || selectedTemplate.name}
          </div>
        ) : null}

        {editableParameters.map((parameter) => {
          const isDateField = selectedTemplate?.parameterFormat === "named" && isDateParameterName(parameter);
          return (
            <label key={parameter} className="flex flex-col gap-1">
              <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
                {selectedTemplate?.parameterFormat === "named" ? parameter.replaceAll("_", " ") : `Variable {{${parameter}}}`}
              </span>
              {isDateField ? (
                <input
                  type="date"
                  value={dateDrafts[parameter] ?? ""}
                  onChange={(event) => {
                    const iso = event.target.value;
                    setDateDrafts((current) => ({ ...current, [parameter]: iso }));
                    setValues((current) => ({ ...current, [parameter]: iso ? formatIsoDateForDisplay(iso) : "" }));
                    setPreview(null);
                  }}
                  className="min-h-[40px] border-[1.5px] border-line bg-paper px-3 text-[11.5px] outline-none focus:border-ink"
                />
              ) : (
                <input
                  value={values[parameter] ?? ""}
                  onChange={(event) => { setValues((current) => ({ ...current, [parameter]: event.target.value })); setPreview(null); }}
                  className="min-h-[40px] border-[1.5px] border-line bg-paper px-3 text-[11.5px] outline-none focus:border-ink"
                />
              )}
            </label>
          );
        })}

        <div className="flex gap-1.5 border-[1.5px] border-line p-1">
          <button
            type="button"
            onClick={() => setSendMode("now")}
            className={`min-h-[36px] flex-1 text-[11px] font-bold ${sendMode === "now" ? "bg-ink text-paper" : "text-mute"}`}
          >
            Send now
          </button>
          <button
            type="button"
            onClick={() => setSendMode("schedule")}
            className={`min-h-[36px] flex-1 text-[11px] font-bold ${sendMode === "schedule" ? "bg-ink text-paper" : "text-mute"}`}
          >
            Schedule for later
          </button>
        </div>

        {sendMode === "schedule" ? (
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
              Send at ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            </span>
            <input
              type="datetime-local"
              value={scheduledAtLocal}
              onChange={(event) => setScheduledAtLocal(event.target.value)}
              className="min-h-[42px] border-[1.5px] border-line bg-paper px-3 text-[12px] outline-none focus:border-ink"
            />
          </label>
        ) : null}

        {preview ? (
          <div className="flex flex-col gap-1.5 border-[1.5px] border-line p-3 text-[11px]">
            <div className="flex justify-between"><span className="text-mute">Eligible recipients</span><strong>{preview.eligible}</strong></div>
            <div className="flex justify-between"><span className="text-mute">Skipped / ineligible</span><strong>{preview.skipped}</strong></div>
            <div className="flex justify-between"><span className="text-mute">Cost{sendMode === "schedule" ? " (estimate)" : ""}</span><strong>{preview.requiredCredits.toLocaleString("en-IN")} credits</strong></div>
            <div className="flex justify-between"><span className="text-mute">Available now</span><strong>{preview.availableCredits.toLocaleString("en-IN")} credits</strong></div>
            {sendMode === "schedule" ? (
              <p className="text-[10px] text-mute">Recipients, opt-outs and credits are rechecked again at the scheduled time — this is a snapshot, not a reservation.</p>
            ) : null}
          </div>
        ) : null}

        {sendMode === "schedule" ? (
          <>
            {!preview ? (
              <button
                type="button"
                disabled={pending || !groupId || !selectedTemplate || editableParameters.some((key) => !values[key]?.trim())}
                onClick={reviewBroadcast}
                className="min-h-[42px] border-[1.5px] border-ink px-3 text-[12px] font-bold text-ink disabled:opacity-40"
              >
                {pending ? "Checking…" : "Preview current estimate (optional)"}
              </button>
            ) : null}
            <button
              type="button"
              disabled={pending || !groupId || !selectedTemplate || !scheduledAtLocal || editableParameters.some((key) => !values[key]?.trim())}
              onClick={scheduleBroadcast}
              className="min-h-[44px] bg-hi px-3 text-[12px] font-bold text-ink disabled:opacity-40"
            >
              {pending ? "Scheduling…" : "Schedule campaign"}
            </button>
          </>
        ) : preview ? (
          preview.requiredCredits <= preview.availableCredits ? (
            <button type="button" disabled={pending} onClick={sendBroadcast} className="min-h-[44px] bg-hi px-3 text-[12px] font-bold text-ink disabled:opacity-40">
              {pending ? "Queueing…" : `Queue ${preview.eligible} private messages`}
            </button>
          ) : (
            <a href="/dashboard/whatsapp?tab=overview" className="flex min-h-[44px] items-center justify-center border-[1.5px] border-ink px-3 text-[12px] font-bold text-ink">
              Recharge {(preview.requiredCredits - preview.availableCredits).toLocaleString("en-IN")} credits
            </a>
          )
        ) : (
          <button
            type="button"
            disabled={pending || !groupId || !selectedTemplate || editableParameters.some((key) => !values[key]?.trim())}
            onClick={reviewBroadcast}
            className="min-h-[44px] bg-hi px-3 text-[12px] font-bold text-ink disabled:opacity-40"
          >
            {pending ? "Checking…" : "Review recipients and credits"}
          </button>
        )}
        <p className="text-[10px] leading-relaxed text-mute">
          MyFitDesk rechecks the template&apos;s live Meta status, member consent, phone numbers and full credit balance
          {sendMode === "schedule" ? " at the scheduled time" : " before creating the campaign"}.
        </p>
      </section>
    </div>
  );
}
