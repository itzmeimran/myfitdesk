"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import {
  recordMemberPayment,
  type RecordMemberPaymentState,
} from "@/features/payments/actions";
import type { PaymentTarget } from "@/features/payments/payment-target";
import type { MemberPaymentContext } from "@/features/payments/payment-context";
import { termEndDate } from "@/core/membership/renewal";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import { ButtonLabel } from "@/components/ButtonLabel";
import { CardIcon } from "@/core/ui/icons";

const initialState: RecordMemberPaymentState = { error: null };

/** Today's date, "YYYY-MM-DD", in the browser's own local timezone — the
 * person filling this form is presumably at (or near) the branch, so the
 * browser's own clock is the right default/max for the date picker. The
 * server re-validates against the member's actual branch timezone
 * (resolvePaidAtInstant), so this is only ever a UX convenience, never the
 * authoritative check. */
function todayForDateInput(): string {
  return new Date().toLocaleDateString("en-CA");
}

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

const CUSTOM_PLAN = "__custom__";

function rupees(minor: number): string {
  return (minor / 100).toFixed(2);
}

function fieldClass(extra = ""): string {
  return `border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink ${extra}`;
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">{children}</span>
  );
}

/**
 * Record a payment, saying what it is actually for.
 *
 * The form this replaces asked one question — how much — and defaulted the
 * membership to "Not tied to a specific membership" even for a member
 * sitting on a live plan, with no preselection and no amount prefilled. A
 * renewal taken through it produced an orphan payment and left the
 * membership untouched, because nothing in the app could renew a membership
 * at all.
 *
 * The order here is the order the person at the desk actually works in:
 * member → what they're on now → what this money is for → which package →
 * how much → when → how → confirm. Every default comes from
 * `MemberPaymentContext`, resolved server-side, and every date shown for a
 * renewal is the date the server will actually use — the placement rule is
 * the same code on both sides.
 */
export function RecordPaymentForm({
  context,
  initialTarget,
  onSuccess,
}: {
  context: MemberPaymentContext;
  /** Overrides the resolved default — set by the member page's "Renew"
   * button, which exists precisely to put a renewal in front of the user
   * without them having to find it. Ignored when the member has no
   * membership to renew. */
  initialTarget?: PaymentTarget;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(recordMemberPayment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const today = todayForDateInput();

  const current = context.currentTerm;
  const outstandingMinor = current?.outstandingMinor ?? null;
  const hasOutstanding = outstandingMinor !== null && outstandingMinor > 0;
  /** Terms it makes sense to put money towards: the live one plus anything
   * still running. A lapsed term is still listed so a historic balance can
   * be settled, just never preselected. */
  const payableTerms = context.terms;

  // The plan to renew onto: the member's own current plan when it is still
  // offered (a renewal is the *same* plan again — the one thing "Change
  // plan" deliberately cannot do), else the first active plan.
  const defaultPlanId = useMemo(() => {
    if (current?.planId && context.plans.some((p) => p.id === current.planId)) return current.planId;
    return context.plans[0]?.id ?? CUSTOM_PLAN;
  }, [current?.planId, context.plans]);

  const resolvedDefaultTarget: PaymentTarget =
    context.terms.length === 0 ? "none" : hasOutstanding ? "current" : "renew";
  const defaultTarget: PaymentTarget =
    initialTarget === "current" && payableTerms.length === 0 ? resolvedDefaultTarget : initialTarget ?? resolvedDefaultTarget;

  const [target, setTarget] = useState<PaymentTarget>(defaultTarget);
  const [subscriptionId, setSubscriptionId] = useState(current?.id ?? payableTerms[0]?.id ?? "");
  const [planId, setPlanId] = useState(defaultPlanId);
  const [customName, setCustomName] = useState("");
  const [customDays, setCustomDays] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [renewalMode, setRenewalMode] = useState<"chain" | "now">("chain");
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");
  const [paidAtDate, setPaidAtDate] = useState(today);
  /** Null until the user types an amount of their own — see the derivation
   * below. */
  const [amountOverride, setAmountOverride] = useState<string | null>(null);
  /** Set once the user has seen the "this looks like one you just took"
   * warning and chosen to record it anyway. The server re-checks and refuses
   * without the flag, so this is the prompt, not the gate. */
  const [confirmedDuplicate, setConfirmedDuplicate] = useState(false);
  /** Same shape, for the "starting today cancels their live term" warning. */
  const [confirmedSupersede, setConfirmedSupersede] = useState(false);

  const selectedPlan = context.plans.find((p) => p.id === planId) ?? null;
  const isCustom = planId === CUSTOM_PLAN;
  const customDaysNumber = Number(customDays);

  /** The membership's own price — not necessarily what is being handed over
   * today, which is why the amount below stays independently editable. */
  const membershipPriceMinor = isCustom
    ? Math.round((Number(customPrice) || 0) * 100)
    : selectedPlan?.listPriceMinor ?? 0;

  // GST only ever applies to a real plan, never a custom membership — there
  // is no gst_enabled/gst_percent on a one-off custom term. null means "no
  // GST on this plan", not "0%".
  const gstPercent = !isCustom ? selectedPlan?.effectiveGstPercent ?? null : null;
  const gstAmountMinor = gstPercent !== null ? Math.round((membershipPriceMinor * gstPercent) / 100) : 0;
  const membershipTotalMinor = membershipPriceMinor + gstAmountMinor;

  const chaining = context.renewal.basis === "extend";
  /** UPI lands as `pending_confirmation`, so its membership is created only
   * when the money is confirmed. Cancelling a live term for a transfer that
   * has not arrived is exactly what that deferral exists to prevent, so the
   * server refuses it — say so here rather than letting the submit fail. */
  const deferredMethod = method === "upi";
  // A backdated payment starts a *fresh* term on the day the money actually
  // arrived. It never moves an extension, which is pinned to the end of
  // whatever the member already owns — the same rule the server applies.
  const effectiveMode = deferredMethod ? "chain" : renewalMode;
  const renewStart =
    effectiveMode === "now" ? paidAtDate : chaining ? context.renewal.startDate : paidAtDate;
  const renewDuration = isCustom
    ? Number.isInteger(customDaysNumber) && customDaysNumber > 0
      ? customDaysNumber
      : null
    : selectedPlan?.durationDays ?? null;
  const renewEnd = renewDuration ? termEndDate(renewStart, renewDuration) : null;

  // The amount follows whatever the target implies — the outstanding
  // balance, or the package price — until the user types their own figure,
  // after which it is theirs. Derived rather than pushed into state by an
  // effect, so changing target or package updates it in the same render
  // instead of a beat later.
  const suggestedAmountMinor =
    target === "current" ? outstandingMinor ?? null : target === "renew" ? membershipTotalMinor : null;
  const amount =
    amountOverride ??
    (suggestedAmountMinor && suggestedAmountMinor > 0 ? rupees(suggestedAmountMinor) : "");
  // Only carried through to the server when the amount on screen is still
  // exactly the plan's price + GST — the instant the person at the desk
  // types their own figure (a partial payment, a discount), this goes
  // false and the payment is recorded with no GST breakdown at all rather
  // than one that no longer adds up to what was actually collected.
  const gstBreakdownApplies =
    target === "renew" && !isCustom && gstPercent !== null && amountOverride === null && membershipTotalMinor > 0;

  // Paying toward an existing term can't exceed what it's still owed — the
  // server re-checks this authoritatively (record-payment-core.ts), this is
  // just fast feedback before a round trip. Scoped to the *selected* term's
  // own outstanding balance, not just the current one, since target="current"
  // lets a lapsed term with its own balance be picked too.
  const selectedTermOutstanding =
    target === "current" ? payableTerms.find((t) => t.id === subscriptionId)?.outstandingMinor ?? null : null;
  const amountMinorTyped = toMinorUnits(amount);
  const exceedsOutstanding =
    selectedTermOutstanding !== null && amountMinorTyped !== null && amountMinorTyped > selectedTermOutstanding;

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (exceedsOutstanding) e.preventDefault();
  }

  useEffect(() => {
    // Neither a duplicate warning nor a supersede warning is a success —
    // nothing was written, so the sheet must stay open and the form must not
    // reset.
    if (
      wasPending.current &&
      !pending &&
      !state.error &&
      !state.duplicateSuspected &&
      !state.needsConfirmation
    ) {
      // `form.reset()` only restores uncontrolled inputs; every controlled
      // value here has to be put back by hand, or reopening the sheet shows
      // the last payment's figures.
      formRef.current?.reset();
      setConfirmedDuplicate(false);
      setConfirmedSupersede(false);
      setAmountOverride(null);
      setPaidAtDate(today);
      setRenewalMode("chain");
      setMethod("cash");
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, state.duplicateSuspected, state.needsConfirmation, onSuccess, today]);

  const toCancel = state.needsConfirmation ?? [];
  const blockedByFrozen =
    target === "renew" && effectiveMode === "chain" && context.renewal.blockedByFrozenTerm;

  const targetOptions: { value: PaymentTarget; title: string; detail: string }[] = [
    ...(payableTerms.length > 0
      ? [
          {
            value: "current" as const,
            title: "Towards a membership they already have",
            detail: hasOutstanding
              ? `${formatMinor(outstandingMinor!, context.currency)} still outstanding on ${current?.planName}.`
              : current
                ? `${current.planName} — nothing outstanding on it.`
                : "Settle a balance on an existing membership.",
          },
        ]
      : []),
    {
      value: "renew" as const,
      title: context.terms.length === 0 ? "A new membership" : chaining ? "Renew / extend their membership" : "Start a new membership",
      detail: chaining
        ? `Adds a term after their current one — no paid days are lost.`
        : `Starts a term from the payment date.`,
    },
    {
      value: "none" as const,
      title: "Not tied to a membership",
      detail: "A one-off payment — recorded against the member only.",
    },
  ];

  return (
    <form ref={formRef} action={formAction} onSubmit={handleFormSubmit} className="flex flex-col gap-3.5">
      <input type="hidden" name="memberId" value={context.memberId} />
      <input type="hidden" name="target" value={target} />

      {/* ── Member ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-2.5 border-[1.5px] border-line px-3 py-2.5">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[13px] font-bold">{context.memberName}</span>
          <span className="text-[10.5px] text-mute">
            {context.phone ?? "no phone"}
            {context.branchName ? ` · ${context.branchName}` : ""}
          </span>
        </span>
      </div>

      {/* ── Current membership ─────────────────────────────────────────── */}
      {current ? (
        <div className="flex flex-col gap-0.5 border-[1.5px] border-line px-3 py-2.5">
          <Label>Current membership</Label>
          <span className="text-[13px] font-bold">
            {current.planName}
            {current.status === "frozen" ? " (frozen)" : ""}
          </span>
          <span className="text-[11.5px] text-mute">
            {formatIsoDateForDisplay(current.startDate)} – {formatIsoDateForDisplay(current.endDate)}
            {" · "}
            {formatMinor(current.agreedPriceMinor, current.currency)}
          </span>
          {outstandingMinor !== null ? (
            <span className={`text-[11.5px] font-medium ${hasOutstanding ? "text-accent" : "text-mute"}`}>
              {hasOutstanding
                ? `${formatMinor(outstandingMinor, current.currency)} outstanding`
                : "Fully paid"}
            </span>
          ) : null}
        </div>
      ) : (
        <p className="border-[1.5px] border-line px-3 py-2.5 text-[12px] text-mute">
          No membership running right now.
        </p>
      )}

      {context.pendingRenewal ? (
        <p className="border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px] leading-relaxed text-mute">
          A payment awaiting confirmation is already holding{" "}
          <strong className="font-bold text-ink">{context.pendingRenewal.planName}</strong> from{" "}
          {formatIsoDateForDisplay(context.pendingRenewal.startDate)} to{" "}
          {formatIsoDateForDisplay(context.pendingRenewal.endDate)}. Anything renewed now starts
          after that.
        </p>
      ) : null}

      {/* ── What is this payment for? ──────────────────────────────────── */}
      <div className="flex flex-col gap-2">
        <Label>What is this payment for?</Label>
        {targetOptions.map((option) => (
          <label key={option.value} className="flex items-start gap-2">
            <input
              type="radio"
              name="targetChoice"
              checked={target === option.value}
              onChange={() => setTarget(option.value)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-[12.5px] font-medium text-ink">{option.title}</span>
              <span className="text-[11px] leading-relaxed text-mute">{option.detail}</span>
            </span>
          </label>
        ))}
      </div>

      {/* ── Which membership / which package ───────────────────────────── */}
      {target === "current" ? (
        <label className="flex flex-col gap-1.5">
          <Label>Which membership</Label>
          <select
            name="subscriptionId"
            value={subscriptionId}
            onChange={(e) => setSubscriptionId(e.target.value)}
            className={fieldClass()}
          >
            {payableTerms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.planName} ({formatIsoDateForDisplay(t.startDate)} → {formatIsoDateForDisplay(t.endDate)})
                {t.outstandingMinor !== null && t.outstandingMinor > 0
                  ? ` — ${formatMinor(t.outstandingMinor, t.currency)} due`
                  : ""}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {target === "renew" ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <Label>Package</Label>
            <select
              name="planId"
              value={planId === CUSTOM_PLAN ? "" : planId}
              onChange={(e) => setPlanId(e.target.value || CUSTOM_PLAN)}
              className={fieldClass()}
            >
              {context.plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.durationDays}d · {formatMinor(p.listPriceMinor, p.currency)}
                </option>
              ))}
              <option value="">Custom membership</option>
            </select>
          </label>

          {isCustom ? (
            <div className="grid grid-cols-3 gap-2.5">
              <input
                name="planName"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Name *"
                required
                className={fieldClass()}
              />
              <input
                name="durationDays"
                type="number"
                min="1"
                value={customDays}
                onChange={(e) => setCustomDays(e.target.value)}
                placeholder="Days *"
                required
                className={fieldClass()}
              />
              <input
                name="membershipPriceRupees"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
                placeholder="Price (₹) *"
                required
                className={fieldClass()}
              />
            </div>
          ) : (
            <input
              type="hidden"
              name="membershipPriceRupees"
              value={rupees(membershipPriceMinor)}
            />
          )}

          {/* The exact period this buys, before anything is recorded. */}
          <div className="flex flex-col gap-1 border-[1.5px] border-ink px-3 py-2.5">
            <Label>
              {effectiveMode === "now"
                ? "Starts immediately"
                : chaining
                  ? "Extends their membership"
                  : "New membership period"}
            </Label>
            {renewEnd ? (
              <span className="text-[13px] font-bold">
                {formatIsoDateForDisplay(renewStart)} – {formatIsoDateForDisplay(renewEnd)}
              </span>
            ) : (
              <span className="text-[12px] text-mute">Pick a package to see the dates.</span>
            )}
            {deferredMethod ? (
              <span className="text-[11px] leading-relaxed text-mute">
                Created when the UPI transfer is confirmed — not before. Rejecting it creates
                nothing.
              </span>
            ) : null}
            {effectiveMode === "chain" && chaining && context.renewal.anchorEndDate ? (
              <span className="text-[11px] leading-relaxed text-mute">
                Starts the day after {formatIsoDateForDisplay(context.renewal.anchorEndDate)}, so
                nothing they have already paid for is lost.
              </span>
            ) : null}
          </div>

          {chaining ? (
            <div className="flex flex-col gap-2">
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name="renewalModeChoice"
                  checked={effectiveMode === "chain"}
                  onChange={() => setRenewalMode("chain")}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <span className="text-[12px] font-medium text-ink">
                  Schedule after the current membership
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name="renewalModeChoice"
                  checked={effectiveMode === "now"}
                  disabled={deferredMethod}
                  onChange={() => setRenewalMode("now")}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)] disabled:opacity-50"
                />
                <span className="flex flex-col gap-0.5">
                  <span className={`text-[12px] font-medium ${deferredMethod ? "text-mute" : "text-ink"}`}>
                    Switch now
                  </span>
                  <span className="text-[11px] leading-relaxed text-mute">
                    {deferredMethod
                      ? "Not available for UPI — the membership is only created once the transfer is confirmed, so the current one can't be cancelled up front."
                      : "Cancels what is left of the current membership. Nothing is refunded or prorated."}
                  </span>
                </span>
              </label>
            </div>
          ) : null}
          <input type="hidden" name="renewalMode" value={effectiveMode} />
        </div>
      ) : null}

      {blockedByFrozen ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          This member&apos;s membership is frozen. Unfreeze it first — a frozen membership&apos;s end
          date moves when it resumes, so a renewal queued behind it wouldn&apos;t line up.
        </p>
      ) : null}

      {/* ── Amount / date / method ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <Label>Amount collected</Label>
          <input
            name="amountRupees"
            value={amount}
            onChange={(e) => setAmountOverride(e.target.value)}
            placeholder="Amount (₹) *"
            required
            aria-invalid={exceedsOutstanding}
            className={fieldClass(exceedsOutstanding ? "border-accent" : "")}
          />
          {exceedsOutstanding ? (
            <span className="text-[11px] font-medium text-accent">
              Only {formatMinor(selectedTermOutstanding!, context.currency)} is owed on this membership.
            </span>
          ) : null}
        </label>
        <label className="flex flex-col gap-1.5">
          <Label>Method</Label>
          <select
            name="method"
            value={method}
            onChange={(e) => setMethod(e.target.value as (typeof METHODS)[number]["value"])}
            className={fieldClass()}
          >
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {target === "renew" && membershipPriceMinor > 0 ? (
        <div className="flex flex-col gap-0.5">
          {gstPercent !== null ? (
            <p className="text-[11px] leading-relaxed text-mute">
              Membership price {formatMinor(membershipPriceMinor, context.currency)} + GST {gstPercent}%{" "}
              {formatMinor(gstAmountMinor, context.currency)} = {formatMinor(membershipTotalMinor, context.currency)}
            </p>
          ) : (
            <p className="text-[11px] leading-relaxed text-mute">
              Membership price {formatMinor(membershipPriceMinor, context.currency)}
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-mute">
            Collect less now and the rest can be recorded against it later.
          </p>
        </div>
      ) : null}
      {gstBreakdownApplies ? (
        <>
          <input type="hidden" name="gstBaseRupees" value={rupees(membershipPriceMinor)} />
          <input type="hidden" name="gstPercent" value={String(gstPercent)} />
          <input type="hidden" name="gstAmountRupees" value={rupees(gstAmountMinor)} />
        </>
      ) : null}

      <label className="flex flex-col gap-1.5">
        <Label>Payment date — when was this actually received?</Label>
        <input
          name="paidAtDate"
          type="date"
          value={paidAtDate}
          onChange={(e) => setPaidAtDate(e.target.value)}
          max={today}
          required
          className={fieldClass()}
        />
      </label>

      <input name="reference" placeholder="Reference (UPI UTR, cheque no. — optional)" className={fieldClass()} />

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      {toCancel.length > 0 ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
            {toCancel.length === 1
              ? "This cancels their current membership"
              : `This cancels ${toCancel.length} memberships`}
          </span>
          {toCancel.map((t) => (
            <div key={t.id} className="flex flex-col gap-0.5">
              <span className="text-[13px] font-bold text-ink">
                {t.planName}
                {t.frozen ? " (frozen)" : ""}
              </span>
              <span className="text-[11.5px] text-mute">
                {formatIsoDateForDisplay(t.startDate)} – {formatIsoDateForDisplay(t.endDate)} ·{" "}
                {formatMinor(t.amountPaidMinor, t.currency)}
              </span>
              <span className="text-[11.5px] font-medium text-accent">
                {t.daysRemaining === 0
                  ? "Ends today"
                  : `${t.daysRemaining} ${t.daysRemaining === 1 ? "day" : "days"} still unused`}
              </span>
            </div>
          ))}
          <p className="text-[11.5px] leading-relaxed text-mute">
            Nothing is refunded or prorated. Choosing &ldquo;Schedule after the current
            membership&rdquo; instead keeps every paid day.
          </p>
          <label className="flex items-start gap-2 pt-0.5">
            <input
              type="checkbox"
              checked={confirmedSupersede}
              onChange={(e) => setConfirmedSupersede(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12px] font-medium text-ink">
              Cancel {toCancel.length === 1 ? "it" : "them"} and take this payment
            </span>
          </label>
        </div>
      ) : null}

      {state.duplicateSuspected ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
            This may already have been recorded
          </span>
          <p className="text-[11.5px] leading-relaxed text-mute">
            A payment for the same member, amount and method was recorded in the last few minutes —
            possibly by someone else on the desk. Check the member&apos;s payment history before
            taking it again.
          </p>
          <label className="flex items-start gap-2 pt-0.5">
            <input
              type="checkbox"
              checked={confirmedDuplicate}
              onChange={(e) => setConfirmedDuplicate(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12px] font-medium text-ink">
              This is a separate payment — record it
            </span>
          </label>
        </div>
      ) : null}

      {/* Only rendered after the matching warning is accepted. The server
          refuses to write without them, so a replayed request can't skip
          either check. */}
      {confirmedDuplicate ? <input type="hidden" name="confirmDuplicate" value="1" /> : null}
      {confirmedSupersede ? <input type="hidden" name="confirmSupersede" value="1" /> : null}

      <button
        type="submit"
        disabled={
          pending ||
          blockedByFrozen ||
          (!!state.duplicateSuspected && !confirmedDuplicate) ||
          (toCancel.length > 0 && !confirmedSupersede)
        }
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={CardIcon} pending={pending}>
          {pending
            ? "Recording…"
            : toCancel.length > 0
              ? "Confirm and record"
              : state.duplicateSuspected
                ? "Record anyway"
                : target === "renew"
                  ? "Record payment & renew"
                  : "Record payment"}
        </ButtonLabel>
      </button>
    </form>
  );
}
