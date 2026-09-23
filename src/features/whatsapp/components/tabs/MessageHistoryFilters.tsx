"use client";

import { useState } from "react";
import { Select } from "@/components/Select";
import { useNavigationPending } from "@/components/NavigationPending";
import { RefreshIcon } from "@/core/ui/icons";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { STATUS_FILTER_OPTIONS, ORIGIN_FILTER_OPTIONS, CATEGORY_FILTER_OPTIONS } from "@/features/whatsapp/message-labels";

export type MessageHistoryFilterValues = {
  status: string;
  category: string;
  origin: string;
  template: string;
  from: string;
  to: string;
};

const TEMPLATE_OPTIONS = [
  { value: "all", label: "Any template" },
  ...Object.entries(WHATSAPP_TEMPLATES).map(([key, def]) => ({ value: key, label: def.name })),
];

/**
 * Date range / status / template / category / trigger — spec section 11's
 * filter row. Controlled locally and applied on demand (an "Apply" click,
 * not on every keystroke) so five filter changes cost one navigation, not
 * five — each one is a real server-side query filter (see
 * listWhatsAppMessages), never a client-side illusion over one fetched page.
 */
export function MessageHistoryFilters({ initial }: { initial: MessageHistoryFilterValues }) {
  const { navigate, pending } = useNavigationPending();
  const [draft, setDraft] = useState(initial);

  function apply() {
    const params = new URLSearchParams({ tab: "history" });
    if (draft.status !== "all") params.set("status", draft.status);
    if (draft.category !== "all") params.set("category", draft.category);
    if (draft.origin !== "all") params.set("origin", draft.origin);
    if (draft.template !== "all") params.set("template", draft.template);
    if (draft.from) params.set("from", draft.from);
    if (draft.to) params.set("to", draft.to);
    navigate(`/dashboard/whatsapp?${params.toString()}`, { scroll: false });
  }

  function reset() {
    const cleared: MessageHistoryFilterValues = { status: "all", category: "all", origin: "all", template: "all", from: "", to: "" };
    setDraft(cleared);
    navigate("/dashboard/whatsapp?tab=history", { scroll: false });
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  return (
    <div className="flex flex-col gap-2.5 border-[1.5px] border-line p-3.5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Select
          aria-label="Status"
          options={STATUS_FILTER_OPTIONS}
          value={draft.status}
          onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
        />
        <Select
          aria-label="Category"
          options={CATEGORY_FILTER_OPTIONS}
          value={draft.category}
          onChange={(v) => setDraft((d) => ({ ...d, category: v }))}
        />
        <Select
          aria-label="Trigger"
          options={ORIGIN_FILTER_OPTIONS}
          value={draft.origin}
          onChange={(v) => setDraft((d) => ({ ...d, origin: v }))}
        />
        <Select
          aria-label="Template"
          options={TEMPLATE_OPTIONS}
          value={draft.template}
          onChange={(v) => setDraft((d) => ({ ...d, template: v }))}
        />
        <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
          <input
            type="date"
            aria-label="From date"
            value={draft.from}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
            className="min-w-0 flex-1 border-[1.5px] border-line bg-paper px-2 py-2 text-[11.5px] outline-none focus:border-ink"
          />
          <input
            type="date"
            aria-label="To date"
            value={draft.to}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
            className="min-w-0 flex-1 border-[1.5px] border-line bg-paper px-2 py-2 text-[11.5px] outline-none focus:border-ink"
          />
        </div>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={apply}
          disabled={pending || !dirty}
          className="press-scale flex-1 border-[1.5px] border-ink bg-ink py-2 text-[11.5px] font-bold text-paper disabled:pointer-events-none disabled:opacity-40 sm:flex-none sm:px-5"
        >
          {pending ? "Applying…" : "Apply filters"}
        </button>
        <button
          type="button"
          onClick={reset}
          className="press-scale flex items-center gap-1.5 border-[1.5px] border-line px-3 py-2 text-[11.5px] font-bold text-mute hover:border-ink hover:text-ink"
        >
          <RefreshIcon size={13} aria-hidden />
          Reset
        </button>
      </div>
    </div>
  );
}
