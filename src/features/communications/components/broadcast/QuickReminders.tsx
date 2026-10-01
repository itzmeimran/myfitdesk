"use client";

import { useState } from "react";
import type { BulkReminderCategory } from "@/core/membership/status";
import {
  BULK_CATEGORIES,
  BULK_CATEGORY_LABELS,
} from "@/features/communications/templates";
import type { BulkCategoryCounts, BulkMessageTemplates, ChannelAvailability } from "@/features/communications/queries";
import { SendBulkMessageSheet } from "@/features/communications/components/SendBulkMessageSheet";
import { FieldLabel } from "./WorkspaceSection";

/** Short chip wording — the long labels ("Due Members") belong on the sheet. */
const CHIP_LABEL: Record<BulkReminderCategory, string> = {
  due: "Renewal due",
  expiring_soon: "Expiring soon",
  expired: "Expired",
};

/**
 * Renewal reminders for the three membership states, as compact chips beside
 * the audience picker rather than three KPI cards. They are not saved
 * audiences: a chip opens the existing reminder composer for whoever is in
 * that state *right now* (SMS or WhatsApp, with its own approved wording), so
 * the member list can never go stale the way a saved audience can.
 */
export function QuickReminders({
  counts,
  availability,
  templates,
  gymName,
  branchName,
  whatsappCredits,
}: {
  counts: Record<BulkReminderCategory, BulkCategoryCounts>;
  availability: ChannelAvailability;
  templates: BulkMessageTemplates;
  gymName: string;
  branchName: string;
  whatsappCredits: { balance: number; rate: number };
}) {
  const [open, setOpen] = useState<BulkReminderCategory | null>(null);

  return (
    <div className="mt-3 flex flex-col gap-2">
      <FieldLabel hint="Opens the reminder sheet">Quick reminders</FieldLabel>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick reminders">
        {BULK_CATEGORIES.map((category) => {
          const total = counts[category].total;
          return (
            <button
              key={category}
              type="button"
              disabled={total === 0}
              onClick={() => setOpen(category)}
              aria-label={`${BULK_CATEGORY_LABELS[category]}: ${total} ${total === 1 ? "member" : "members"}. Send a reminder`}
              className="press-scale flex min-h-[36px] items-center gap-2 border-[1.5px] border-line bg-paper px-3 text-[12px] font-bold text-ink transition-colors hover:border-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:pointer-events-none disabled:opacity-50"
            >
              {CHIP_LABEL[category]}
              <span className="font-semibold text-mute">· {total.toLocaleString("en-IN")}</span>
            </button>
          );
        })}
      </div>

      {open ? (
        <SendBulkMessageSheet
          open
          onClose={() => setOpen(null)}
          category={open}
          categoryLabel={BULK_CATEGORY_LABELS[open]}
          total={counts[open].total}
          eligible={counts[open].eligible}
          availability={{ whatsapp: availability.whatsapp[open], sms: availability.sms[open] }}
          messageTemplate={templates[open]}
          gymName={gymName}
          branchName={branchName}
          whatsappCredits={whatsappCredits}
        />
      ) : null}
    </div>
  );
}
