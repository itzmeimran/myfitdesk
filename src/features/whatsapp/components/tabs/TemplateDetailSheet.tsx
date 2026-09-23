"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import type { WhatsAppTemplateDefinition } from "@/features/whatsapp/templates";

export function TemplateDetailSheet({
  templateKey,
  def,
  credits,
  children,
  className,
}: {
  templateKey: string;
  def: WhatsAppTemplateDefinition;
  credits: number;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const variableList = Array.from({ length: def.variableCount }, (_, i) => `{{${i + 1}}}`);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>
      {open ? (
        <Sheet open onClose={() => setOpen(false)} eyebrow="Template" title={def.name}>
          <div className="flex flex-col gap-3.5">
            <div className="whitespace-pre-wrap border-[1.5px] border-line bg-sand/40 p-3.5 text-[12.5px] leading-relaxed text-ink">
              {def.sample}
            </div>

            <Row label="Template key" value={templateKey} mono />
            <Row label="Meta template name" value={def.name} mono />
            <Row label="Category" value={def.category} />
            <Row label="Language" value={def.language.toUpperCase()} />
            <Row label="Approval status" value="Approved (confirmed manually — not live-synced with Meta)" />
            <Row label="Header / media" value="None — text-only template" />
            <Row label="Credit cost" value={`${credits} credit${credits === 1 ? "" : "s"} per message`} />
            <Row label="Variables" value={variableList.length > 0 ? variableList.join(", ") : "None"} mono />
            <Row label="Used by" value={def.usedBy.length > 0 ? def.usedBy.join(", ") : "Not currently triggered by any flow"} />

            <p className="border-t-[1.5px] border-line pt-3 text-[11px] leading-relaxed text-mute">
              This app can only reference templates already created and approved by a human in the gym&apos;s
              WhatsApp Manager — it has no way to create, edit or resubmit a template on Meta&apos;s behalf.
            </p>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className={`text-[12.5px] text-ink ${mono ? "font-mono text-[11px]" : ""}`}>{value}</span>
    </div>
  );
}
