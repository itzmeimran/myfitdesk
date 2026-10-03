"use client";
import { DatePicker } from "@/components/DatePicker";


import { useRef, useState } from "react";
import { EXPENSE_PAYMENT_METHODS, expenseCategoryOptions, isSalaryCategory } from "../categories";
import { Select } from "@/components/Select";
import { SearchableSelect, type SearchableSelectOption } from "@/components/SearchableSelect";
import { ID_CARD_ACCEPT, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { CardIcon, UploadImageIcon } from "@/core/ui/icons";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

export function ExpenseFieldset({
  defaults,
  staffOptions,
}: {
  defaults?: {
    category: string;
    amountRupees: string;
    gstEnabled: boolean;
    gstPercent: string;
    expenseDate: string;
    vendor: string;
    paymentMethod: string;
    description: string;
    notes: string;
    payeeStaffMembershipId?: string;
    receiptName?: string | null;
    receiptUrl?: string | null;
  };
  /** Currently enrolled/active staff + trainers, loaded once by the page —
   * never fetched per keystroke (see SearchableSelect's own doc comment). */
  staffOptions: SearchableSelectOption[];
}) {
  const [category, setCategory] = useState(defaults?.category ?? "");
  const [gstEnabled, setGstEnabled] = useState(defaults?.gstEnabled ?? false);
  // The file already on record (edit mode) vs. one just picked in this
  // session — kept apart so "View" only ever points at a file that's
  // actually been uploaded, never a not-yet-submitted local pick.
  const existingReceiptLabel = defaults?.receiptName ?? null;
  const existingReceiptUrl = defaults?.receiptUrl ?? null;
  const [pickedFileName, setPickedFileName] = useState<string | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const receiptDisplayName = pickedFileName ?? (removeReceipt ? null : existingReceiptLabel);
  const showViewLink = !pickedFileName && !removeReceipt && existingReceiptUrl;

  function handleReceiptChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setPickedFileName(file ? file.name : null);
    setRemoveReceipt(false);
  }

  function handleRemoveReceipt() {
    if (receiptInputRef.current) receiptInputRef.current.value = "";
    setPickedFileName(null);
    setRemoveReceipt(true);
  }

  return (
    <>
      <Select
        name="category"
        options={expenseCategoryOptions(defaults?.category)}
        value={category}
        onChange={setCategory}
        placeholder="Category *"
        aria-label="Category"
        required
        requiredMessage="Choose a category."
      />
      {category.trim().toLowerCase() === "inventory purchase" ? (
        <p className="text-[10.5px] text-mute">
          Real product purchases are already counted in Cost of Goods Sold from the Inventory module — only use
          this category for something the Inventory screen doesn&apos;t cover.
        </p>
      ) : null}

      {isSalaryCategory(category) ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-mute">Paid to *</span>
          <SearchableSelect
            name="payeeStaffMembershipId"
            options={staffOptions}
            defaultValue={defaults?.payeeStaffMembershipId ?? ""}
            placeholder="Choose a staff member or trainer"
            searchPlaceholder="Search staff or trainers…"
            aria-label="Paid to"
            required
            requiredMessage="Choose who this salary was paid to."
            emptyMessage="No active staff or trainers on this branch yet."
            noResultsMessage="No one matches that search."
          />
        </label>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <input name="amountRupees" placeholder="Amount (₹) *" defaultValue={defaults?.amountRupees} required className={fieldClass} />
        <DatePicker name="expenseDate"
defaultValue={defaults?.expenseDate}
required
ariaLabel={"expenseDate"}
size="field" />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <input name="vendor" placeholder="Vendor / payee (optional)" defaultValue={defaults?.vendor} className={fieldClass} />
        <Select
          name="paymentMethod"
          options={[{ value: "", label: "Not specified" }, ...EXPENSE_PAYMENT_METHODS]}
          defaultValue={defaults?.paymentMethod ?? ""}
          placeholder="Payment method (optional)"
          aria-label="Payment method"
        />
      </div>

      <input name="description" placeholder="Description (optional)" defaultValue={defaults?.description} className={fieldClass} />
      <textarea name="notes" placeholder="Notes (optional)" defaultValue={defaults?.notes} rows={2} className={`${fieldClass} resize-none`} />

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-bold text-mute">Bill / receipt (optional)</span>
        <button
          type="button"
          onClick={() => receiptInputRef.current?.click()}
          className="flex min-h-[64px] w-full items-center gap-3 border-[1.5px] border-dashed border-line px-3.5 py-3 text-left transition-colors hover:border-ink"
        >
          <CardIcon size={20} className="flex-shrink-0 text-mute3" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[12px] font-bold text-ink">
              {receiptDisplayName ?? "Add bill / receipt"}
            </span>
            <span className="text-[10.5px] text-mute">Image or PDF · up to {AVATAR_MAX_SIZE_LABEL}</span>
          </span>
          {showViewLink ? (
            <a
              href={existingReceiptUrl ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex-shrink-0 text-[11px] font-bold text-accent"
            >
              View
            </a>
          ) : null}
          {receiptDisplayName ? (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                handleRemoveReceipt();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  e.preventDefault();
                  handleRemoveReceipt();
                }
              }}
              className="flex-shrink-0 text-[11px] font-bold text-accent"
            >
              Remove
            </span>
          ) : (
            <UploadImageIcon size={18} className="flex-shrink-0 text-mute3" aria-hidden />
          )}
        </button>
        <input
          ref={receiptInputRef}
          type="file"
          name="receipt"
          accept={ID_CARD_ACCEPT}
          className="hidden"
          onChange={handleReceiptChange}
        />
        {removeReceipt ? <input type="hidden" name="removeReceipt" value="on" /> : null}
      </div>

      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          defaultChecked={gstEnabled}
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        This expense includes GST
      </label>
      {gstEnabled ? (
        <input
          name="gstPercent"
          type="number"
          step="0.01"
          min="0"
          max="100"
          placeholder="GST % (e.g. 18)"
          defaultValue={defaults?.gstPercent}
          className={fieldClass}
        />
      ) : null}
    </>
  );
}
