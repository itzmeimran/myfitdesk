"use client";

import Link from "next/link";
import { LeadStatusControl } from "./LeadStatusControl";
import { EditLeadSheet } from "./EditLeadSheet";
import { ConvertLeadSheet } from "./ConvertLeadSheet";
import { BackIcon, CallIcon, WhatsAppIcon } from "@/core/ui/icons";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import type { LeadRow } from "../queries";

const SOURCE_LABEL: Record<string, string> = {
  walk_in: "Walk-in",
  instagram: "Instagram",
  facebook: "Facebook",
  website: "Website",
  whatsapp: "WhatsApp",
  referral: "Referral",
  advertisement: "Advertisement",
  other: "Other",
};

export function LeadDetailView({
  lead,
  plans,
  staff,
  assignedStaffName,
  interestedPlanName,
  branchSuffix,
}: {
  lead: LeadRow;
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  assignedStaffName: string | null;
  interestedPlanName: string | null;
  branchSuffix: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <Link href={`/dashboard/leads${branchSuffix}`} className="flex items-center gap-1.5 text-[11px] font-bold text-mute">
        <BackIcon size={13} aria-hidden /> All leads
      </Link>

      <div className="flex flex-col gap-2 border-[1.5px] border-line p-4">
        <span className="font-display text-[19px] tracking-[-0.02em]">{lead.name}</span>
        <span className="text-[11.5px] text-mute">
          {SOURCE_LABEL[lead.source] ?? lead.source} · Added {formatIsoDateForDisplay(lead.created_at.slice(0, 10))}
        </span>
        {lead.phone_e164 ? (
          <div className="flex gap-2">
            <a
              href={`tel:${lead.phone_e164}`}
              className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 border-[1.5px] border-line text-[11.5px] font-bold"
            >
              <CallIcon size={13} aria-hidden /> {formatE164ForDisplay(lead.phone_e164)}
            </a>
            <a
              href={`https://wa.me/${lead.phone_e164.replace("+", "")}`}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-[38px] items-center justify-center gap-1.5 border-[1.5px] border-line px-3 text-[11.5px] font-bold"
            >
              <WhatsAppIcon size={13} aria-hidden />
            </a>
          </div>
        ) : null}
        {lead.email ? <span className="text-[11.5px] text-mute">{lead.email}</span> : null}
      </div>

      <LeadStatusControl leadId={lead.id} status={lead.status} />

      {lead.status !== "converted" ? <ConvertLeadSheet lead={lead} /> : null}

      <div className="grid grid-cols-2 gap-2.5">
        {lead.age !== null ? <Detail label="Age" value={String(lead.age)} /> : null}
        {lead.gender ? <Detail label="Gender" value={lead.gender} /> : null}
        {interestedPlanName ? <Detail label="Interested plan" value={interestedPlanName} /> : null}
        {lead.interested_service ? <Detail label="Interested service" value={lead.interested_service} /> : null}
        {assignedStaffName ? <Detail label="Assigned to" value={assignedStaffName} /> : null}
        {lead.expected_joining_date ? (
          <Detail label="Expected joining" value={formatIsoDateForDisplay(lead.expected_joining_date)} />
        ) : null}
        {lead.follow_up_date ? <Detail label="Follow-up" value={formatIsoDateForDisplay(lead.follow_up_date)} /> : null}
        {lead.last_contacted_at ? (
          <Detail label="Last contacted" value={formatIsoDateForDisplay(lead.last_contacted_at.slice(0, 10))} />
        ) : null}
      </div>

      {lead.notes ? (
        <div className="flex flex-col gap-1 border-[1.5px] border-line p-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">Notes</span>
          <p className="text-[12.5px] leading-relaxed">{lead.notes}</p>
        </div>
      ) : null}

      {lead.status === "converted" && lead.converted_at ? (
        <p className="border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px] text-mute">
          Converted on {formatIsoDateForDisplay(lead.converted_at.slice(0, 10))}.
        </p>
      ) : null}

      <EditLeadSheet lead={lead} plans={plans} staff={staff} />
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-[1.5px] border-line p-2.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{label}</span>
      <span className="text-[12.5px] font-bold capitalize">{value}</span>
    </div>
  );
}
