"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { Button } from "@/components/Button";
import { LiveDot } from "@/components/LiveDot";
import { formatMinor } from "@/core/money/format";
import { setHideFinancialAmounts } from "@/features/preferences/actions";
import { ShowIcon, HideIcon, ReceiptIcon } from "@/core/ui/icons";

const MASK = "••••••";

/** One figure in the breakdown row under the headline. */
function Figure({
  label,
  value,
  hidden,
  tone,
  box,
  labelTone,
}: {
  label: string;
  value: string;
  hidden: boolean;
  tone?: string;
  /** Border and fill of the tile, so Spent reads warm and Net reads green. */
  box?: string;
  labelTone?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 border px-4 py-3.5 ${box ?? "border-inkline bg-ink2"}`}>
      <span className={`text-[10px] font-bold uppercase tracking-[0.14em] ${labelTone ?? "text-mute3"}`}>{label}</span>
      <span className={`truncate font-display text-[19px] tabular-nums md:text-[22px] ${tone ?? ""}`}>
        {hidden ? MASK : value}
      </span>
    </div>
  );
}

/**
 * The Overview "Collected this month" card.
 *
 * **The eye toggle is persisted** (migration 0070). It used to be local
 * `useState`, which meant hiding takings at a front desk lasted exactly as
 * long as the page did — every navigation and every reload put the numbers
 * back on screen, which makes a privacy control worse than not having one.
 * It now writes `user_preferences.hide_financial_amounts` for this user
 * alone, so it survives a reload and follows them to another device, and the
 * same switch appears in Settings → Personal preferences.
 *
 * The write is fire-and-forget on purpose: the mask has already flipped
 * locally, and if the save fails the only consequence is that the choice
 * does not outlive the page — exactly the behaviour this replaces, never a
 * worse one. It is masking, not access control; the card is owner-only via
 * `canSeeFinancialReports`, and `payments_select` (migration 0025) is what
 * actually keeps these numbers from staff.
 *
 * **What the figures mean**, because two of them are new and easy to
 * misread: `collectedMinor` is already net of refunds (see
 * `getRevenueSummary` — gross minus refunds, with refunds attributed to when
 * they happened). `Net` here is that figure minus recorded expenses: cash in
 * minus cash out, for this branch, this month. It is deliberately **not**
 * the Financial Reports profit line, which also counts product sales and
 * their cost of goods and excludes inventory purchases from operating
 * expenses — so the card says "Net" and links to Reports rather than
 * claiming to be profit.
 *
 * **No progress bar.** This used to draw a filled bar for
 * `collected / (collected + pending)` — with no pending payments at all
 * (the common case) that ratio is always 100%, which reads as "target
 * met" when there was never a target to meet. There is no collection
 * target or budget anywhere in this schema, so a decorative bar that
 * implies progress toward one is misleading rather than informative;
 * removed rather than kept for visual balance.
 */
export function CollectedCard({
  collectedMinor,
  currency,
  pendingMinor,
  pendingCount,
  dueMinor,
  dueCount,
  refundedMinor,
  spentMinor,
  expenseCount,
  reportsHref,
  initialHidden,
  duesHref,
}: {
  collectedMinor: number;
  currency: string;
  pendingMinor: number;
  pendingCount: number;
  dueMinor: number;
  dueCount: number;
  /** Already subtracted from `collectedMinor`; shown so a month that moved
   * because of a refund says so instead of quietly shrinking. */
  refundedMinor: number;
  /** This month's recorded expenses, GST included. */
  spentMinor: number;
  /** How many expense rows that is. Zero means this gym does not record
   * expenses, so the spend and net figures are omitted entirely rather than
   * shown as a ₹0.00 that reads like a claim. */
  expenseCount: number;
  reportsHref: string;
  /** This viewer's saved preference (migration 0070), not a fresh default. */
  initialHidden: boolean;
  /** "Chase dues" opens unpaid memberships and payments awaiting
   * confirmation (`?dues=1`) on the Payments screen. */
  duesHref: string;
}) {
  const [hidden, setHidden] = useState(initialHidden);

  const toggle = () => {
    const next = !hidden;
    setHidden(next);
    void setHideFinancialAmounts(next).catch(() => {
      // Non-fatal by design — see the doc comment above.
    });
  };

  const hasDues = dueCount > 0 || pendingCount > 0;
  const pendingText = dueCount > 0
    ? `${hidden ? MASK : formatMinor(dueMinor, currency)} due · ${dueCount} membership${dueCount === 1 ? "" : "s"}`
    : pendingCount > 0
      ? `${hidden ? MASK : formatMinor(pendingMinor, currency)} awaiting confirmation · ${pendingCount} payment${pendingCount === 1 ? "" : "s"}`
      : null;

  const hasExpenses = expenseCount > 0;
  const netMinor = collectedMinor - spentMinor;
  const showBreakdown = refundedMinor > 0 || hasExpenses;

  // Dynamic, plain-language explanation of the sign — never just a bare
  // negative number for someone scanning the card quickly (section 6B).
  // Masked the same way every other figure on this card is, so toggling
  // "hide amounts" hides this too, not just the headline number.
  const netSentence =
    netMinor === 0
      ? "Collections matched expenses exactly this month."
      : netMinor > 0
        ? `Collections exceeded expenses by ${hidden ? MASK : formatMinor(netMinor, currency)} this month.`
        : `Expenses exceeded collections by ${hidden ? MASK : formatMinor(-netMinor, currency)} this month.`;

  return (
    <div
      className="db-in relative flex flex-col gap-3 overflow-hidden border border-inkline bg-ink p-4 text-paper md:p-6"
      style={{ "--d": "0.55s" } as CSSProperties}
    >
      <span
        aria-hidden
        className="db-grow absolute inset-x-0 top-0 h-[3px] bg-hi"
        style={{ "--d": "0.7s" } as CSSProperties}
      />
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-hi">
          Collected this month
        </span>
        <button
          type="button"
          onClick={toggle}
          aria-label={hidden ? "Show amounts" : "Hide amounts"}
          aria-pressed={hidden}
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center border border-inkline text-mute3 transition-colors hover:border-hi hover:text-hi"
        >
          {hidden ? <HideIcon size={18} aria-hidden /> : <ShowIcon size={18} aria-hidden />}
        </button>
      </div>
      <span className="font-display text-[32px] leading-none tracking-[-0.02em] md:text-[44px]">
        {hidden ? (
          MASK
        ) : (
          <AnimatedNumber value={collectedMinor} format={(n) => formatMinor(Math.round(n), currency)} />
        )}
      </span>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {hasDues ? (
          <>
            <span className="flex items-center gap-2 text-[13px] text-mute3">
              <LiveDot className="bg-hi" />
              {pendingText}
            </span>
            <Button variant="ink" size="sm" icon={ReceiptIcon} href={duesHref}>
              Chase dues
            </Button>
          </>
        ) : (
          // Never "Nothing pending" next to a live "Chase dues" link —
          // when there is nothing to chase, there is no link (section 6C).
          <span className="flex items-center gap-2 text-[13px] text-ok-on-ink">
            <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-ok-on-ink" />
            No outstanding dues
          </span>
        )}
      </div>

      {showBreakdown ? (
        <div className="mt-1 flex flex-col gap-3 border-t border-inkline pt-4">
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3">
            {refundedMinor > 0 ? (
              <Figure
                label="Refunded"
                value={formatMinor(refundedMinor, currency)}
                hidden={hidden}
                tone="text-mute3"
              />
            ) : null}
            {hasExpenses ? (
              <Figure
                label="Spent"
                value={formatMinor(spentMinor, currency)}
                hidden={hidden}
                box="border-[#5c2f1f] bg-[#231915]"
                labelTone="text-deny-on-ink"
              />
            ) : null}
            {hasExpenses ? (
              <Figure
                label="Net"
                value={formatMinor(netMinor, currency)}
                hidden={hidden}
                tone={netMinor < 0 ? "text-hi" : ""}
                box="border-[#33503a] bg-[#1c241d]"
                labelTone="text-ok-on-ink"
              />
            ) : null}
          </div>
          {hasExpenses ? (
            <p className={`text-[11px] leading-snug ${netMinor < 0 ? "font-bold text-hi" : "text-mute3"}`}>
              {netSentence}
            </p>
          ) : null}
          {hasExpenses ? (
            <Link href={reportsHref} className="text-[10px] leading-snug text-mute3 hover:text-hi">
              Net is collections minus expenses. Product sales and cost of goods are in Financial
              Reports →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
