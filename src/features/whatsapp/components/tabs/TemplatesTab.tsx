import { createClient } from "@/core/db/server-client";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { getLiveWhatsAppTemplateCatalog } from "@/features/whatsapp/live-templates";
import { SectionHeading } from "@/components/SectionHeading";

const STATUS_CLASS: Record<string, string> = {
  APPROVED: "border-[#0a8a6f] text-[#0a8a6f]",
  PENDING: "border-[#9a6b00] text-[#9a6b00]",
  IN_APPEAL: "border-[#9a6b00] text-[#9a6b00]",
  PAUSED: "border-accent text-accent",
  REJECTED: "border-accent text-accent",
  DISABLED: "border-accent text-accent",
};

/** Live Meta catalogue for the WABA that would send for this organization.
 * This intentionally performs a request-time Graph call and does not fall
 * back to the static catalogue: stale "Approved" data is more harmful than
 * an honest sync error on an operational screen. */
export async function TemplatesTab({ organizationId }: { organizationId: string }) {
  const supabase = await createClient();
  const [catalog, rates] = await Promise.all([
    getLiveWhatsAppTemplateCatalog(supabase, organizationId),
    getWhatsAppCreditRates(supabase),
  ]);

  if (!catalog.ok) {
    return (
      <div className="flex flex-col gap-3 border-[1.5px] border-accent bg-accent/8 p-4">
        <SectionHeading label="Live Meta templates" />
        <p className="text-[12px] font-semibold text-accent">Couldn&apos;t sync templates from Meta.</p>
        <p className="text-[11.5px] text-mute">{catalog.error}</p>
        <p className="text-[10.5px] text-mute">No cached approval status is shown because it could be stale.</p>
        <a href="/dashboard/whatsapp?tab=templates" className="w-fit border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold text-ink">
          Retry live sync
        </a>
      </div>
    );
  }

  const approved = catalog.templates.filter((template) => template.status === "APPROVED").length;
  const fetchedLabel = new Date(catalog.fetchedAt).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="flex flex-col gap-4">
      <SectionHeading
        label="Live Meta templates"
        note={`${approved} of ${catalog.templates.length} approved · synced ${fetchedLabel}`}
      />
      <p className="text-[11.5px] leading-relaxed text-mute">
        Read directly from the {catalog.senderMode === "managed" ? "MyFitDesk shared" : "gym-owned"} WhatsApp
        Business Account. Refresh this page after approving, pausing or editing a template in WhatsApp Manager.
      </p>
      <a href="/dashboard/whatsapp?tab=templates" className="w-fit border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold text-ink">
        Refresh from Meta
      </a>

      {catalog.templates.length === 0 ? (
        <div className="border-[1.5px] border-line px-4 py-10 text-center text-[12px] text-mute">
          Meta returned no templates for this WhatsApp Business Account.
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-line border-[1.5px] border-line">
          {catalog.templates.map((template) => (
            <div key={`${template.name}:${template.language}`} className="flex flex-col gap-2 px-4 py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-all font-mono text-[12px] font-bold text-ink">{template.name}</p>
                  <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-relaxed text-mute">
                    {template.body || "No body text returned by Meta."}
                  </p>
                </div>
                <span
                  className={`flex-shrink-0 border-[1.5px] px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                    STATUS_CLASS[template.status] ?? "border-line text-mute"
                  }`}
                >
                  {template.status.replaceAll("_", " ")}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-mute">
                <span>{template.language}</span>
                <span className="uppercase">{template.category}</span>
                <span>{rates[template.category]} credits/message</span>
                <span>{template.parameterFormat} parameters</span>
                <span>
                  {template.parameterFormat === "named"
                    ? template.parameterNames.join(", ") || "No body variables"
                    : `${template.parameterCount} body variable${template.parameterCount === 1 ? "" : "s"}`}
                </span>
                {template.headerFormat ? <span>{template.headerFormat} header</span> : null}
                <span className={template.sendableByMyFitDesk ? "font-semibold text-[#0a8a6f]" : "text-accent"}>
                  {template.sendableByMyFitDesk ? "Broadcast-ready" : "Not supported by the broadcast composer"}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
