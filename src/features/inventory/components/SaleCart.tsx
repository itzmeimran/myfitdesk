"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { DatePicker } from "@/components/DatePicker";
import { IconButton } from "@/components/IconButton";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Select } from "@/components/Select";
import { useToast } from "@/components/Toast";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { formatMinor } from "@/core/money/format";
import { CardIcon, CashIcon, DeleteIcon, SaleIcon } from "@/core/ui/icons";
import { recordInvoiceSale, type SaleFormState } from "../actions";
import { priceCartLine, summarizeCart, type CartLineInput } from "../cart-math";
import { MemberPicker } from "./MemberPicker";

export type CartProduct = {
  id: string;
  name: string;
  code: string;
  /** Units that can actually be sold now — expired stock is excluded. */
  sellable: number;
  priceMinor: number;
  costMinor: number;
  gstPercent: number | null;
};

type CartLine = CartLineInput & { key: string; productId: string };

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

const DISCOUNT_MODES = [
  { value: "amount", label: "₹" },
  { value: "percent", label: "%" },
];

const initialState: SaleFormState = { error: null };
const fieldClass = "w-full min-w-0 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink";
const labelClass = "flex min-w-0 flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";

function newLine(product: CartProduct): CartLine {
  return {
    key: crypto.randomUUID(),
    productId: product.id,
    quantity: "1",
    unitPrice: (product.priceMinor / 100).toFixed(2),
    discountMode: "amount",
    discountValue: "",
    gstPercent: product.gstPercent !== null ? String(product.gstPercent) : "",
  };
}

/**
 * The sale screen: any number of products, one customer, one payment, one
 * invoice. Totals are shown live but only as a preview — the server prices
 * every line again from what was typed and the database writes the invoice
 * and all of its lines in a single transaction, so a failure on any line
 * records nothing at all.
 */
export function SaleCart({
  products,
  branchId,
  currency,
  initialProductId,
  showProfit,
}: {
  products: CartProduct[];
  branchId: string;
  currency: string;
  initialProductId: string | null;
  showProfit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [state, formAction, pending] = useActionState(recordInvoiceSale, initialState);
  const byId = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const [lines, setLines] = useState<CartLine[]>(() => {
    const first = initialProductId ? byId.get(initialProductId) : undefined;
    return first ? [newLine(first)] : [];
  });
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");
  const [hasMember, setHasMember] = useState(false);
  const today = todayIsoInTimeZone("Asia/Kolkata");
  const keyRef = useRef<string | null>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const wasPending = useRef(false);

  const priced = lines.map((line) => {
    const product = byId.get(line.productId);
    return priceCartLine(line, product?.sellable ?? 0, product?.costMinor ?? 0);
  });
  const summary = summarizeCart(priced);
  const money = (minor: number) => formatMinor(minor, currency);

  // A failed attempt wrote nothing, so the next one is a new attempt: it gets
  // a fresh key, which lets the person fix the cart and resubmit. The key is
  // only held across a retry of the *same* submission (a lost response).
  useEffect(() => {
    if (state.error) keyRef.current = null;
  }, [state]);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      toast.success("Sale recorded.");
      const target = state.invoiceId
        ? `/dashboard/inventory/invoices/${state.invoiceId}?branch=${branchId}`
        : `/dashboard/inventory?branch=${branchId}`;
      router.push(target);
    }
    wasPending.current = pending;
  }, [pending, state, branchId, router, toast]);

  function update(key: string, patch: Partial<CartLineInput>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addProduct(productId: string) {
    const product = byId.get(productId);
    if (!product) return;
    setLines((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (!existing) return [...current, newLine(product)];
      // Picking a product that is already in the cart adds one more of it,
      // instead of a second line that would fight the first over stock.
      return current.map((line) =>
        line === existing
          ? { ...line, quantity: String(Math.min(product.sellable, (Number(line.quantity) || 0) + 1)) }
          : line,
      );
    });
  }

  const payload = JSON.stringify(
    lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity,
      unitPriceRupees: line.unitPrice,
      discountMode: line.discountMode,
      discountValue: line.discountValue || null,
      gstPercent: line.gstPercent || null,
    })),
  );

  return (
    <form
      action={formAction}
      onSubmit={() => {
        keyRef.current ??= crypto.randomUUID();
        if (keyInputRef.current) keyInputRef.current.value = keyRef.current;
      }}
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start"
    >
      <input type="hidden" name="lines" value={payload} />
      <input type="hidden" name="paymentMethod" value={method} />
      <input type="hidden" name="idempotencyKey" ref={keyInputRef} defaultValue="" />

      <div className="flex min-w-0 flex-col gap-5">
        <section className="flex flex-col gap-3" aria-label="Products">
          <div className="flex flex-col gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Add a product</span>
            <SearchableSelect
              aria-label="Add a product"
              placeholder="Search products…"
              searchPlaceholder="Name or product ID"
              emptyMessage="No products with sellable stock."
              noResultsMessage="No products match."
              value=""
              onChange={addProduct}
              options={products.map((product) => ({
                value: product.id,
                label: product.name,
                hint: `${product.code} · ${product.sellable} in stock`,
                trailingText: formatMinor(product.priceMinor, currency),
              }))}
            />
          </div>

          {lines.length === 0 ? (
            <p className="border-[1.5px] border-dashed border-line px-4 py-8 text-center text-[12.5px] text-mute">
              Add the products this customer is buying. You can add as many as you need before recording the sale.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {lines.map((line, index) => {
                const product = byId.get(line.productId);
                const result = priced[index]!;
                return (
                  <li key={line.key} className="@container flex flex-col gap-3 border-[1.5px] border-line bg-paper p-3.5 sm:p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <strong className="break-words text-[13.5px]">{product?.name ?? "Product"}</strong>
                        <span className="text-[11px] text-mute">
                          {product?.code} · {product?.sellable ?? 0} sellable
                        </span>
                      </div>
                      <IconButton
                        icon={DeleteIcon}
                        label={`Remove ${product?.name ?? "product"}`}
                        variant="danger"
                        onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 @xl:grid-cols-4">
                      <label className={labelClass}>
                        Quantity
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={product?.sellable}
                          value={line.quantity}
                          onChange={(event) => update(line.key, { quantity: event.target.value })}
                          className={fieldClass}
                        />
                      </label>
                      <label className={labelClass}>
                        Unit price (₹)
                        <input
                          inputMode="decimal"
                          value={line.unitPrice}
                          onChange={(event) => update(line.key, { unitPrice: event.target.value })}
                          className={fieldClass}
                        />
                      </label>
                      <div className={labelClass}>
                        Discount
                        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-1.5">
                          <Select
                            aria-label={`Discount type for ${product?.name ?? "product"}`}
                            value={line.discountMode}
                            onChange={(value) => update(line.key, { discountMode: value === "percent" ? "percent" : "amount" })}
                            options={DISCOUNT_MODES}
                          />
                          <input
                            inputMode="decimal"
                            aria-label={`Discount for ${product?.name ?? "product"}`}
                            placeholder="0"
                            value={line.discountValue}
                            onChange={(event) => update(line.key, { discountValue: event.target.value })}
                            className={fieldClass}
                          />
                        </div>
                      </div>
                      <label className={labelClass}>
                        GST %
                        <input
                          inputMode="decimal"
                          placeholder="None"
                          value={line.gstPercent}
                          onChange={(event) => update(line.key, { gstPercent: event.target.value })}
                          className={fieldClass}
                        />
                      </label>
                    </div>

                    <div className="flex items-baseline justify-between gap-3 text-[12px]">
                      {result.error ? (
                        <span role="alert" className="font-medium text-accent">{result.error}</span>
                      ) : (
                        <span className="text-mute">Line total</span>
                      )}
                      <strong className="tabular-nums">{money(result.totalMinor)}</strong>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-3 border-[1.5px] border-line bg-paper p-3.5 sm:p-4" aria-label="Customer">
          <MemberPicker branchId={branchId} onSelectedChange={(member) => setHasMember(Boolean(member))} />
          {hasMember ? (
            <p className="text-[11.5px] text-mute">The invoice uses this member&apos;s name and mobile number.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className={labelClass}>
                Customer name (optional)
                <input name="customerName" maxLength={120} autoComplete="off" placeholder="Walk-in customer" className={fieldClass} />
              </label>
              <div className={labelClass}>
                Mobile (to share the invoice)
                <PhoneInputIN name="customerPhone" />
              </div>
            </div>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-col gap-4 border-[1.5px] border-line bg-paper p-3.5 sm:p-4 lg:sticky lg:top-4">
        <div className="flex flex-col gap-1">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Payment method</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-2">
            {METHODS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={method === entry.value}
                onClick={() => setMethod(entry.value)}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 border-[1.5px] px-2 text-[11px] font-bold uppercase transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                  method === entry.value ? "border-ink bg-ink text-paper" : "border-line text-mute hover:border-ink hover:text-ink"
                }`}
              >
                {entry.value === "cash" ? <CashIcon size={14} aria-hidden /> : null}
                {entry.value === "card" ? <CardIcon size={14} aria-hidden /> : null}
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <label className={labelClass}>
          Sale date
          <DatePicker name="saleDate" defaultValue={today} max={today} required size="field" ariaLabel="Sale date" />
        </label>

        <label className={labelClass}>
          Notes
          <textarea name="notes" rows={2} maxLength={500} placeholder="Optional" className={`${fieldClass} resize-none`} />
        </label>

        <dl className="flex flex-col gap-1.5 border-[1.5px] border-line bg-sand/40 px-3 py-3 text-[12px]">
          <div className="flex justify-between gap-3">
            <dt>Subtotal</dt>
            <dd className="tabular-nums">{money(summary.subtotalMinor)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Discount</dt>
            <dd className="tabular-nums">−{money(summary.discountMinor)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>GST</dt>
            <dd className="tabular-nums">{money(summary.gstMinor)}</dd>
          </div>
          {showProfit ? (
            <div className={`flex justify-between gap-3 ${summary.profitMinor < 0 ? "text-accent" : "text-positive"}`}>
              <dt>Profit after discount</dt>
              <dd className="tabular-nums">{money(summary.profitMinor)}</dd>
            </div>
          ) : null}
          <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-2 font-bold">
            <dt>Total</dt>
            <dd className="font-display text-[20px] leading-none tabular-nums">{money(summary.totalMinor)}</dd>
          </div>
        </dl>

        {state.error ? (
          <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {state.error}
          </p>
        ) : null}

        <Button type="submit" variant="primary" fullWidth icon={SaleIcon} disabled={!summary.valid} pending={pending} pendingLabel="Recording sale…">
          {summary.valid ? `Record sale · ${money(summary.totalMinor)}` : "Record sale"}
        </Button>
      </aside>
    </form>
  );
}
