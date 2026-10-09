"use client";

import { useState } from "react";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { ConfirmIcon, FilterIcon, RestoreIcon } from "@/core/ui/icons";
import { PRODUCT_CATEGORIES } from "../categories";
import { INVENTORY_FILTERS, INVENTORY_SORTS, type InventoryView } from "../view";

const DEFAULT_FILTER = "active";
const DEFAULT_CATEGORY = "all";

/**
 * Every inventory filter behind one button, so the screen carries a search box
 * and a single "Filters" control instead of a tab strip plus two dropdowns.
 * Choices apply as they are made (the list behind the sheet updates), so there
 * is no separate Apply step — "Done" only closes it. The button's count is the
 * number of filters narrowing the list; sorting is a preference, not a filter,
 * so it is not counted.
 */
export function InventoryFilterSheet({
  view,
  onChange,
  onReset,
}: {
  view: InventoryView;
  onChange: (key: "filter" | "category" | "sort", value: string) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const activeCount = (view.filter !== DEFAULT_FILTER ? 1 : 0) + (view.category !== DEFAULT_CATEGORY ? 1 : 0);

  return (
    <>
      <Button variant="secondary" icon={FilterIcon} onClick={() => setOpen(true)} aria-haspopup="dialog">
        Filters
        {activeCount > 0 ? (
          <span className="ml-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center bg-ink px-1 text-[10px] text-paper">
            {activeCount}
          </span>
        ) : null}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Inventory" title="Filter products">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-mute2">Show</span>
            <div role="radiogroup" aria-label="Product status" className="flex flex-col border-[1.5px] border-line">
              {INVENTORY_FILTERS.map((entry, index) => {
                const active = view.filter === entry.value;
                return (
                  <button
                    key={entry.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onChange("filter", entry.value)}
                    className={`flex min-h-[44px] items-center justify-between gap-3 px-3.5 text-left text-[13px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink ${
                      index > 0 ? "border-t border-line" : ""
                    } ${active ? "bg-ink text-paper" : "hover:bg-sand/50"}`}
                  >
                    <span>{entry.label}</span>
                    <span className={`tabular-nums ${active ? "text-paper" : "text-mute2"}`}>{view.counts[entry.value]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-mute2">Category</span>
            <Select
              value={view.category}
              onChange={(value) => onChange("category", value)}
              options={[{ value: "all", label: "All categories" }, ...PRODUCT_CATEGORIES]}
              aria-label="Filter by category"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-mute2">Sort by</span>
            <Select
              value={view.sort}
              onChange={(value) => onChange("sort", value)}
              options={INVENTORY_SORTS}
              aria-label="Sort products"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <Button variant="secondary" icon={RestoreIcon} onClick={onReset} disabled={activeCount === 0 && view.sort === INVENTORY_SORTS[0].value}>
              Reset
            </Button>
            <Button variant="primary" icon={ConfirmIcon} onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
