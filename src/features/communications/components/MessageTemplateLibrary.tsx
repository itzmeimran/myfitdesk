"use client";

import { useMemo, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CopyIcon, ConfirmIcon, TemplateIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import {
  LIBRARY_CATEGORIES,
  LIBRARY_CATEGORY_LABELS,
  MESSAGE_TEMPLATE_LIBRARY,
  renderLibraryTemplate,
  type LibraryTemplate,
  type LibraryTemplateCategory,
} from "../template-library";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

/** Phase 1 of the template-library build plan (see BULK-TEMPLATE-CATALOG.md
 * at the repo root): browse a curated library of message templates, fill in
 * a few placeholders, and copy the finished text — no automated sending.
 *
 * Deliberately NOT wired into startBulkCommunication/processBulkCommunicationBatch
 * (../actions.ts) or any credit-consuming send path. Automating delivery
 * for any of these needs a real Meta-approved WhatsApp template per
 * template (see @/features/whatsapp/templates.ts's WHATSAPP_TEMPLATES —
 * none of these 15 exist there yet), which is an external approval process
 * this app's code cannot complete on its own. SMS/MSG91 is out of scope for
 * this feature entirely — the owner decision recorded in
 * BULK-TEMPLATE-CATALOG.md's build plan. Until a template is approved and
 * added to that registry, "copy the finished message" is the one capability
 * this library can honestly offer — the owner pastes it into WhatsApp
 * Business, an SMS app, or anywhere else themselves. */
export function MessageTemplateLibrary({ gymName }: { gymName: string }) {
  const [activeCategory, setActiveCategory] = useState<LibraryTemplateCategory>("general");
  const [openTemplate, setOpenTemplate] = useState<LibraryTemplate | null>(null);

  const visible = useMemo(
    () => MESSAGE_TEMPLATE_LIBRARY.filter((t) => t.category === activeCategory),
    [activeCategory],
  );

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-[15px]">Message library</h2>
        <span className="text-[10px] text-mute">{MESSAGE_TEMPLATE_LIBRARY.length} templates</span>
      </div>
      <p className="text-[11px] text-mute">
        Ready-made wording for common gym announcements. Fill it in and copy the finished message — sending it is
        up to you (WhatsApp, SMS, or anywhere else) until a template is approved for automatic delivery.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {LIBRARY_CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setActiveCategory(category)}
            className={`press-scale border-[1.5px] px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.06em] ${
              activeCategory === category ? "border-ink bg-ink text-paper" : "border-line text-mute"
            }`}
          >
            {LIBRARY_CATEGORY_LABELS[category]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {visible.map((template) => (
          <button
            key={template.slug}
            type="button"
            onClick={() => setOpenTemplate(template)}
            className="press-scale flex flex-col gap-1.5 border-[1.5px] border-line p-3.5 text-left hover:border-ink"
          >
            <span className="flex items-center gap-2">
              <TemplateIcon size={ICON_SIZE.nav} className="flex-shrink-0 text-mute" aria-hidden />
              <span className="text-[12.5px] font-bold">{template.name}</span>
            </span>
            <span className="text-[10.5px] text-mute">{template.description}</span>
          </button>
        ))}
      </div>

      {openTemplate ? (
        <TemplateComposerSheet template={openTemplate} gymName={gymName} onClose={() => setOpenTemplate(null)} />
      ) : null}
    </div>
  );
}

function TemplateComposerSheet({
  template,
  gymName,
  onClose,
}: {
  template: LibraryTemplate;
  gymName: string;
  onClose: () => void;
}) {
  const [memberName, setMemberName] = useState("");
  const [gym, setGym] = useState(gymName);
  const [values, setValues] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  const rendered = renderLibraryTemplate(template.body, {
    member_name: memberName,
    gym_name: gym,
    ...values,
  });

  return (
    <Sheet open onClose={onClose} eyebrow="Message library" title={template.name}>
      <div className="flex flex-col gap-3">
        <p className="text-[11px] text-mute">{template.description}</p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            value={memberName}
            onChange={(e) => setMemberName(e.target.value)}
            placeholder="Member name (leave blank to fill in later)"
            className={fieldClass}
          />
          <input value={gym} onChange={(e) => setGym(e.target.value)} placeholder="Gym name" className={fieldClass} />
        </div>

        {template.placeholders.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {template.placeholders.map((key) => (
              <input
                key={key}
                value={values[key] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                placeholder={placeholderLabel(key)}
                className={fieldClass}
              />
            ))}
          </div>
        ) : null}

        <div className="whitespace-pre-wrap border-[1.5px] border-line bg-sand p-3.5 text-[12.5px] leading-relaxed">
          {rendered}
        </div>

        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(rendered);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              // Clipboard access can be blocked (non-secure context, denied
              // permission) — the text is still visible above to copy by hand.
            }
          }}
          className="press-scale flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
        >
          {copied ? <ConfirmIcon size={ICON_SIZE.button} aria-hidden /> : <CopyIcon size={ICON_SIZE.button} aria-hidden />}
          {copied ? "Copied" : "Copy message"}
        </button>
      </div>
    </Sheet>
  );
}

/** Turns a snake_case placeholder key into a readable input label — e.g.
 * "offer_details" -> "Offer details". Small enough not to need a lookup
 * table alongside template-library.ts's own placeholder lists. */
function placeholderLabel(key: string): string {
  const words = key.split("_");
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}
