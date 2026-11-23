"use client";

import Link from "next/link";
import { LeadStatusControl } from "./LeadStatusControl";
import { EditLeadSheet } from "./EditLeadSheet";
import { ConvertLeadSheet } from "./ConvertLeadSheet";
import { FollowUpCard } from "./FollowUpCard";
import { LeadActivityTimeline } from "./LeadActivityTimeline";
import { statusPillClass } from "@/core/ui/status-style";
import { BackIcon, CallIcon, WhatsAppIcon, ConfirmIcon, NextIcon } from "@/core/ui/icons";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { LEAD_SOURCE_LABEL, lostReasonLabel } from "../labels";
import type { LeadRow, LeadActivityRow } from "../queries";

export function LeadDetailView({
  lead,
  plans,
  staff,
  assignedStaffName,
  interestedPlanName,
  activities,
  todayIso,
  branchSuffix,
}: {
  lead: LeadRow;
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  assignedStaffName: string | null;
  interestedPlanName: string | null;
  activities: LeadActivityRow[];
  todayIso: string;
  branchSuffix: string;
}) {
  const details: { label: string; value: string }[] = [];
  if (lead.age !== null) details.push({ label: "Age", value: String(lead.age) });
  if (lead.gender) details.push({ label: "Gender", value: lead.gender });
  if (interestedPlanName) details.push({ label: "Interested plan", value: interestedPlanName });
  if (lead.interested_service) details.push({ label: "Interested service", value: lead.interested_service });
  if (assignedStaffName) details.push({ label: "Assigned to", value: assignedStaffName });
  if (lead.expected_joining_date)
    details.push({ label: "Expected joining", value: formatIsoDateForDisplay(lead.expected_joining_date) });
  if (lead.last_contacted_at)
    details.push({ label: "Last contacted", value: formatIsoDateForDisplay(lead.last_contacted_at.slice(0, 10)) });
  if (lead.referred_by_name) details.push({ label: "Referred by", value: lead.referred_by_name });

  const subtitleParts = [
    LEAD_SOURCE_LABEL[lead.source] ?? lead.source,
    `added ${formatIsoDateForDisplay(lead.created_at.slice(0, 10))}`,
  ];

  return (
    <div className="flex flex-col gap-5">
      <Link
        href={`/dashboard/leads${branchSuffix}`}
        className="group flex w-fit items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute transition-colors hover:text-ink"
      >
        <BackIcon size={12} aria-hidden className="transition-transform group-hover:-translate-x-0.5" />
        All leads
      </Link>

      <div className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            {lead.status === "converted" ? (
              <span
                className={`w-fit px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(
                  "converted",
                )}`}
              >
                Converted
              </span>
            ) : null}
            <span className="font-display text-[24px] leading-tight tracking-[-0.02em] text-paper md:text-[28px]">
              {lead.name}
            </span>
            <span className="text-[11.5px] text-paper/65">{subtitleParts.join(" · ")}</span>
          </div>

          {lead.phone_e164 ? (
            <div className="flex flex-shrink-0 gap-2">
              <a
                href={`tel:${lead.phone_e164}`}
                className="press-scale flex min-h-[40px] items-center justify-center gap-1.5 border-[1.5px] border-paper/30 px-3 text-[11.5px] font-bold text-paper transition-colors hover:border-paper"
              >
                <CallIcon size={13} aria-hidden /> {formatE164ForDisplay(lead.phone_e164)}
              </a>
              {lead.whatsapp_opt_out ? (
                <span className="flex min-h-[40px] items-center justify-center gap-1.5 border-[1.5px] border-paper/30 px-3 text-[11.5px] font-bold text-paper/65">
                  <WhatsAppIcon size={13} aria-hidden /> WhatsApp blocked
                </span>
              ) : (
                <a
                  href={`https://wa.me/${lead.phone_e164.replace("+", "")}`}
                  target="_blank"
                  rel="noreferrer"
                  className="press-scale flex min-h-[40px] items-center justify-center gap-1.5 bg-hi px-3 text-[11.5px] font-bold text-ink transition-colors hover:bg-paper"
                >
                  <WhatsAppIcon size={13} aria-hidden /> Message
                </a>
              )}
            </div>
          ) : null}
        </div>

        {lead.email ? <span className="text-[11.5px] text-paper/65">{lead.email}</span> : null}
      </div>

      {lead.status === "converted" && lead.converted_member_id ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-[1.5px] border-ink bg-sand/40 p-3">
          <div className="flex items-center gap-2">
            <ConfirmIcon size={16} aria-hidden className="flex-shrink-0 text-ink" />
            <div className="flex flex-col gap-0.5">
              <span className="text-[12.5px] font-bold">Converted to member</span>
              {lead.converted_at ? (
                <span className="text-[10.5px] text-mute">{formatIsoDateForDisplay(lead.converted_at.slice(0, 10))}</span>
              ) : null}
            </div>
          </div>
          <Link
            href={`/dashboard/members/${lead.converted_member_id}${branchSuffix}`}
            className="group flex items-center gap-1 text-[11.5px] font-bold text-accent transition-colors hover:text-ink"
          >
            View member
            <NextIcon size={11} aria-hidden className="transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      ) : null}

      {lead.status === "lost" && lead.lost_reason ? (
        <div className="flex flex-col gap-0.5 border-[1.5px] border-line p-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">Lost reason</span>
          <span className="text-[12.5px] font-bold">{lostReasonLabel(lead.lost_reason)}</span>
          {lead.lost_reason_note ? <p className="text-[12px] leading-relaxed text-mute">{lead.lost_reason_note}</p> : null}
        </div>
      ) : null}

      {lead.status !== "converted" ? (
        <div className="flex flex-col gap-3">
          <LeadStatusControl leadId={lead.id} status={lead.status} />
          <FollowUpCard lead={lead} todayIso={todayIso} />
          <ConvertLeadSheet lead={lead} interestedPlanName={interestedPlanName} />
        </div>
      ) : null}

      {details.length > 0 ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {details.map((d) => (
            <Detail key={d.label} label={d.label} value={d.value} />
          ))}
        </div>
      ) : null}

      {lead.notes ? (
        <div className="flex flex-col gap-1 border-[1.5px] border-line p-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">Notes</span>
          <p className="text-[12.5px] leading-relaxed">{lead.notes}</p>
        </div>
      ) : null}

      <EditLeadSheet lead={lead} plans={plans} staff={staff} />

      <LeadActivityTimeline activities={activities} />
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-[1.5px] border-line p-2.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{label}</span>
      <span className="truncate text-[12.5px] font-bold capitalize">{value}</span>
    </div>
  );
}
