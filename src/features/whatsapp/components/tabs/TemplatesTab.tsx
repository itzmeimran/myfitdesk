import { createClient } from "@/core/db/server-client";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { MANAGED_TEMPLATE_CATALOG } from "@/features/whatsapp/meta-managed-templates";
import { SectionHeading } from "@/components/SectionHeading";
import { TemplateDetailSheet } from "./TemplateDetailSheet";

/**
 * Two distinct template lists, deliberately not merged into one — they
 * describe different things:
 *
 *  - The internal 7-template registry (WHATSAPP_TEMPLATES) is what a GYM'S
 *    OWN connected WABA sends. This app has no way to know a gym's own
 *    template's real Meta approval state, so it's labelled honestly:
 *    "confirmed manually", not a live sync.
 *  - MyFitDesk's managed-WABA catalog (meta-managed-templates.ts) is real,
 *    known approval data — only used when a gym has NOT connected its own
 *    number and falls back to MyFitDesk's shared one. Its approved/pending
 *    split is genuine, not assumed.
 */
export async function TemplatesTab() {
  const supabase = await createClient();
  const rates = await getWhatsAppCreditRates(supabase);

  const entries = Object.entries(WHATSAPP_TEMPLATES) as [keyof typeof WHATSAPP_TEMPLATES, (typeof WHATSAPP_TEMPLATES)[keyof typeof WHATSAPP_TEMPLATES]][];
  const approvedManaged = MANAGED_TEMPLATE_CATALOG.filter((m) => m.status === "approved").length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <SectionHeading label="Your own WhatsApp Business number" />
        <p className="text-[11px] leading-relaxed text-mute">
          Every template this app can send once your gym connects its own number. Approval status is confirmed
          manually, not synced live from Meta — the first sign of a real problem (paused, rejected, or not yet
          approved) is always a failed send, shown in Message History.
        </p>
        <div className="flex flex-col divide-y-[1.5px] divide-line border-[1.5px] border-line">
          {entries.map(([key, def]) => {
            const credits = rates[def.category];
            return (
              <TemplateDetailSheet
                key={key}
                templateKey={key}
                def={def}
                credits={credits}
                className="flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-sand/30"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-bold text-ink">{def.name}</span>
                  <span className="border-[1.5px] border-line px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
                    {def.category}
                  </span>
                </div>
                <p className="text-[11.5px] text-mute">{def.description}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-mute">
                  <span className="font-bold text-ink">
                    {credits} credit{credits === 1 ? "" : "s"}
                  </span>
                  <span>Approved</span>
                  <span>{def.language.toUpperCase()}</span>
                  <span className="truncate">{def.usedBy.length > 0 ? def.usedBy.join(" · ") : "Not currently used"}</span>
                </div>
              </TemplateDetailSheet>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <SectionHeading
          label="MyFitDesk's shared number"
          note={`${approvedManaged} of ${MANAGED_TEMPLATE_CATALOG.length} approved`}
        />
        <p className="text-[11px] leading-relaxed text-mute">
          Only used while your gym hasn&apos;t connected its own WhatsApp Business number. Real Meta approval
          status — only an Approved one can actually send while you&apos;re using MyFitDesk&apos;s number.
        </p>
        <div className="flex flex-col divide-y divide-line border-[1.5px] border-line">
          {MANAGED_TEMPLATE_CATALOG.map((m) => (
            <div key={m.metaTemplateName} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-bold text-ink">{m.metaTemplateName}</p>
                <p className="truncate text-[11px] text-mute">{m.description}</p>
              </div>
              <span
                className={`flex-shrink-0 border-[1.5px] px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                  m.status === "approved" ? "border-[#0a8a6f] text-[#0a8a6f]" : "border-mute3 text-mute3"
                }`}
              >
                {m.status === "approved" ? "Approved" : "Pending"}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
