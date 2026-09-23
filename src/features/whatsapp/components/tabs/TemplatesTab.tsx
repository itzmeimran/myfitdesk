import { createClient } from "@/core/db/server-client";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { TemplateDetailSheet } from "./TemplateDetailSheet";

/**
 * The real 7-template registry (spec section 6/7) — nothing here is
 * editable (this app has no path to change a Meta template, only to
 * reference one a human already approved), and approval status is labelled
 * honestly: this app has no live sync with Meta's own approval state, so
 * every template shows "Approved (confirmed manually)" rather than either a
 * stale hardcoded "Pending" or a fabricated live check.
 */
export async function TemplatesTab() {
  const supabase = await createClient();
  const rates = await getWhatsAppCreditRates(supabase);

  const entries = Object.entries(WHATSAPP_TEMPLATES) as [keyof typeof WHATSAPP_TEMPLATES, (typeof WHATSAPP_TEMPLATES)[keyof typeof WHATSAPP_TEMPLATES]][];

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] leading-relaxed text-mute">
        Every template this app can send. Approval status is confirmed manually, not synced live from Meta — the
        first sign of a real problem (paused, rejected, or not yet approved) is always a failed send, shown in
        Message History.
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
  );
}
