"use client";

import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  recordMemberPayment,
  type RecordMemberPaymentState,
} from "@/features/payments/actions";
import type { PaymentTarget } from "@/features/payments/payment-target";
import type { MemberPaymentContext } from "@/features/payments/payment-context";
import {
  PAYMENT_METHOD_OPTIONS,
  balanceAfter,
  buildPaymentSummary,
  ctaLabel,
  defaultPaymentTarget,
  daysLabel,
  parseAmountMinor,
  referenceSpec,
  termsEndedBySwitch,
  totalUnusedDays,
  validatePaymentForm,
  type PaymentFormField,
  type PaymentMethodValue,
} from "@/features/payments/payment-form-logic";
import { planChoiceLabel } from "@/features/subscriptions/plan-label";
import { termEndDate } from "@/core/membership/renewal";
import { addDaysToIsoDate, formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import { formatMinorTrimmed, toMinorUnits } from "@/core/money/format";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { MAX } from "@/core/validation/limits";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";
import { SearchableSelect } from "@/components/SearchableSelect";
import { CardIcon, RefreshIcon, WarningIcon } from "@/core/ui/icons";
import { prepareMemberDevicesForRenewal } from "@/features/smart-access/actions";

const initialState: RecordMemberPaymentState = { error: null };

const CUSTOM_PLAN = "__custom__";

function rupees(minor: number): string {
  return (minor / 100).toFixed(2);
}

/** The amount as it is suggested in the field: "19999", or "19999.50" when
 * there are real paise. Same value as `rupees()`, just without a ".00" the
 * person would have to read past. */
function suggestedText(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : rupees(minor);
}

function fieldClass(invalid = false, extra = ""): string {
  return `min-h-[44px] border-[1.5px] bg-paper px-3 py-2.5 text-[13px] outline-none transition-colors hover:border-mute3 focus:border-ink ${
    invalid ? "border-accent" : "border-line"
  } ${extra}`;
}

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
      {children}
    </label>
  );
}

function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-[11px] font-medium text-accent">
      {message}
    </p>
  );
}

/** One label / figure line of the payment calculation. */
function FigureRow({
  label,
  value,
  strong = false,
  accent = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[12px] text-mute">{label}</span>
      <span
        className={`tabular-nums ${strong ? "text-[14px] font-bold" : "text-[12.5px] font-medium"} ${
          accent ? "text-accent" : "text-ink"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * Record a payment, saying what it is actually for.
 *
 * The order is the order the person at the desk works in: who → what they hold
 * now → what this money is for → (a renewal's package and dates) → how much →
 * how and when → a last look at the whole thing → record. Every default comes
 * from `MemberPaymentContext`, resolved server-side, and every date shown for
 * a renewal is the date the server will use — the placement rule is the same
 * code on both sides.
 *
 * The rules that decide whether a submission is allowed live in
 * `payment-form-logic.ts` (and are tested there); the server re-checks every
 * one of them, so nothing here is a gate, only fast feedback.
 *
 * "Switch immediately" is the one destructive choice, so it is never submitted
 * on the strength of this screen alone: the first submit goes to the server
 * *without* consent, which writes nothing and answers with exactly which
 * memberships would end; that is shown in a dialog, and only "Confirm switch"
 * sends the second, consenting request.
 */
export function RecordPaymentForm({
  context,
  initialTarget,
  onSuccess,
  onChangeMember,
  action = recordMemberPayment,
  warmDoorInventory = false,
}: {
  context: MemberPaymentContext;
  /** Overrides the resolved default — set by the member page's "Renew"
   * button, which exists precisely to put a renewal in front of the user
   * without them having to find it. Ignored when the member has no
   * membership to renew, or nothing owing to pay towards. */
  initialTarget?: PaymentTarget;
  onSuccess?: () => void;
  /** When the form is reached through the global search, the member card is
   * where "Change" lives — one card, not a second one above it. */
  onChangeMember?: () => void;
  /** The server action the form submits to. Always `recordMemberPayment`
   * outside tests; a test page passes a stand-in so the confirmation
   * round trip can be driven without a database. */
  action?: typeof recordMemberPayment;
  /** True only while a real payment sheet is open. */
  warmDoorInventory?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  /** Closes the gap between a click and React re-rendering the button
   * disabled — a second click, or Enter, inside that frame would otherwise
   * start a second submission. */
  const submitLock = useRef(false);
  const resubmitAfterConfirm = useRef(false);
  const today = context.todayIso || todayIsoDate();
  const currency = context.currency;
  const money = (minor: number) => formatMinorTrimmed(minor, currency);

  const current = context.currentTerm;

  // Terms that can still take money. A cancelled term is not one of them —
  // the server refuses it — and one with nothing owing has nothing to pay.
  // `null` (the balance couldn't be computed) stays in: the server decides.
  const owingTerms = useMemo(
    () =>
      context.terms.filter(
        (t) => t.status !== "cancelled" && (t.outstandingMinor === null || t.outstandingMinor > 0),
      ),
    [context.terms],
  );
  const canPayExisting = owingTerms.length > 0;
  const currentOwes = !!current && (current.outstandingMinor ?? 0) > 0;

  // The plan to renew onto: the member's own current plan when it is still
  // offered (a renewal is the *same* plan again — the one thing "Change
  // plan" deliberately cannot do), else the first active plan.
  const defaultPlanId = useMemo(() => {
    if (current?.planId && context.plans.some((p) => p.id === current.planId)) return current.planId;
    return context.plans[0]?.id ?? CUSTOM_PLAN;
  }, [current?.planId, context.plans]);

  const resolvedDefaultTarget = defaultPaymentTarget(context.terms);
  const requestedTarget: PaymentTarget =
    initialTarget === "current" && !canPayExisting
      ? resolvedDefaultTarget
      : (initialTarget ?? resolvedDefaultTarget);
  // A payment not tied to a membership is hidden for now, and "pay existing"
  // is only offered while something is owed, so neither can be the start.
  const defaultTarget: PaymentTarget =
    requestedTarget === "none" || (requestedTarget === "current" && !canPayExisting) ? "renew" : requestedTarget;

  const [target, setTarget] = useState<PaymentTarget>(defaultTarget);

  useEffect(() => {
    if (!warmDoorInventory || target !== "renew") return;
    const refresh = () => { void prepareMemberDevicesForRenewal(context.memberId).catch(() => {}); };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [warmDoorInventory, target, context.memberId]);
  const [subscriptionId, setSubscriptionId] = useState(
    (currentOwes ? current?.id : undefined) ?? owingTerms[0]?.id ?? "",
  );
  const [planId, setPlanId] = useState(defaultPlanId);
  const [customName, setCustomName] = useState("");
  const [customDays, setCustomDays] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [renewalMode, setRenewalMode] = useState<"chain" | "now">("chain");
  const [method, setMethod] = useState<PaymentMethodValue>("cash");
  const [reference, setReference] = useState("");
  const [paidAtDate, setPaidAtDate] = useState(today);
  /** Where a *fresh* membership begins, when the person picks a date of their
   * own (e.g. an expired member renewing for an upcoming date). Null means it
   * follows the payment date, which is the long-standing default. Unlike the
   * payment date, this may be in the future. */
  const [startDateOverride, setStartDateOverride] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  /** Null until the user types an amount of their own — see the derivation
   * below. */
  const [amountOverride, setAmountOverride] = useState<string | null>(null);
  /** Set once the user has seen the "this looks like one you just took"
   * warning and chosen to record it anyway. The server re-checks and refuses
   * without the flag, so this is the prompt, not the gate. */
  const [confirmedDuplicate, setConfirmedDuplicate] = useState(false);
  /** Consent to switch, and what it was given FOR. Agreeing to end one
   * membership is not agreeing to end another, so it counts only while the
   * package, date and mode are what they were when it was given — and only for
   * the one submission it was given to: it is tied to the server response the
   * dialog was showing, so the moment that submission returns (success or
   * failure) the consent is void and the next try asks again. */
  const [switchConsent, setSwitchConsent] = useState<{
    fingerprint: string;
    forState: RecordMemberPaymentState;
  } | null>(null);
  /** The server response whose dialog has been answered (either way). */
  const [answeredState, setAnsweredState] = useState<RecordMemberPaymentState | null>(null);
  /** Field messages stay quiet until the person has tried to submit (or left
   * the field) — nobody wants "Enter an amount" shouting at them on open. */
  const [attempted, setAttempted] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<PaymentFormField, boolean>>>({});

  const selectedPlan = context.plans.find((p) => p.id === planId) ?? null;
  const isCustom = planId === CUSTOM_PLAN;
  const customDaysNumber = Number(customDays);

  /** The membership's own price — not necessarily what is being handed over
   * today, which is why the amount below stays independently editable. */
  const membershipPriceMinor = isCustom
    ? (toMinorUnits(customPrice) ?? 0)
    : (selectedPlan?.listPriceMinor ?? 0);

  // GST only ever applies to a real plan, never a custom membership — there
  // is no gst_enabled/gst_percent on a one-off custom term. null means "no
  // GST on this plan", not "0%".
  const gstPercent = !isCustom ? (selectedPlan?.effectiveGstPercent ?? null) : null;
  const gstAmountMinor = gstPercent !== null ? Math.round((membershipPriceMinor * gstPercent) / 100) : 0;
  const membershipTotalMinor = membershipPriceMinor + gstAmountMinor;

  const chaining = context.renewal.basis === "extend";
  // A backdated payment starts a *fresh* term on the day the money actually
  // arrived. It never moves an extension, which is pinned to the end of
  // whatever the member already owns — the same rule the server applies.
  const switchingNow = target === "renew" && chaining && renewalMode === "now";
  const freshStart = startDateOverride || paidAtDate;
  const renewStart = renewalMode === "now" ? paidAtDate : chaining ? context.renewal.startDate : freshStart;
  const renewDuration = isCustom
    ? Number.isInteger(customDaysNumber) && customDaysNumber > 0
      ? customDaysNumber
      : null
    : (selectedPlan?.durationDays ?? null);
  const renewEnd = renewDuration
    ? termEndDate(
        renewStart,
        renewDuration,
        chaining && renewalMode === "chain" ? context.renewal.anchorEndDate : null,
      )
    : null;

  // What a payment toward an existing membership is capped at: the balance on
  // the *selected* term, not just the current one.
  const selectedOwingTerm = owingTerms.find((t) => t.id === subscriptionId) ?? null;
  const payableMinor: number | null =
    target === "current"
      ? (selectedOwingTerm?.outstandingMinor ?? null)
      : target === "renew"
        ? membershipTotalMinor > 0
          ? membershipTotalMinor
          : null
        : null;

  // The amount follows whatever the target implies — the outstanding
  // balance, or the package price — until the user types their own figure,
  // after which it is theirs. Derived rather than pushed into state by an
  // effect, so changing target or package updates it in the same render
  // instead of a beat later.
  const suggestedAmountMinor = payableMinor;
  const amount = amountOverride ?? (suggestedAmountMinor && suggestedAmountMinor > 0 ? suggestedText(suggestedAmountMinor) : "");
  const receivedMinor = parseAmountMinor(amount);
  const receivedUsable = receivedMinor !== null && receivedMinor > 0 ? receivedMinor : null;
  const balanceMinor = balanceAfter(payableMinor, receivedUsable);

  // Only carried through to the server when the amount on screen is still
  // exactly the plan's price + GST, untouched by the person recording it —
  // the instant they type their own figure (a partial payment, a discount),
  // this goes false and the payment is recorded with no GST breakdown at all
  // rather than one that no longer adds up to what was actually collected.
  const gstBreakdownApplies =
    target === "renew" && !isCustom && gstPercent !== null && amountOverride === null && membershipTotalMinor > 0;

  const referenceRule = referenceSpec(method);

  const errors = validatePaymentForm({
    target,
    method,
    amountText: amount,
    payableMinor,
    paidAtDate,
    todayIso: today,
    reference,
    subscriptionId,
    planId,
    isCustom,
    customName,
    customDays,
    customPrice,
  });
  const blockedByFrozen = target === "renew" && renewalMode === "chain" && context.renewal.blockedByFrozenTerm;
  const shown = (field: PaymentFormField) => (attempted || touched[field] ? errors[field] : undefined);
  const touch = (field: PaymentFormField) => setTouched((t) => (t[field] ? t : { ...t, [field]: true }));

  // ── What "Switch immediately" would end ──────────────────────────────────
  const endedBySwitch = switchingNow
    ? termsEndedBySwitch(context.terms, {
        startDate: renewStart,
        endDate: renewEnd,
        groupId: isCustom ? null : (selectedPlan?.groupId ?? null),
      })
    : [];
  const daysLost = totalUnusedDays(endedBySwitch, context.todayIso);
  // Same rule as the server: a term whose last day is today costs nothing to
  // end (a frozen one is always worth a warning).
  const switchLosesAnything = endedBySwitch.some((t) => t.status === "frozen") || daysLost > 0;
  const switchFingerprint = `${planId}|${customDays}|${paidAtDate}|${renewalMode}`;
  const switchConsentGiven =
    switchConsent !== null && switchConsent.fingerprint === switchFingerprint && switchConsent.forState === state;

  // The server answers a switch that would end live memberships with exactly
  // which ones, having written nothing. Show that, rather than a number this
  // screen worked out for itself.
  const switchDialogOpen = !!state.needsConfirmation && state.needsConfirmation.length > 0 && answeredState !== state;

  useEffect(() => {
    if (switchConsentGiven && resubmitAfterConfirm.current) {
      resubmitAfterConfirm.current = false;
      formRef.current?.requestSubmit();
    }
  }, [switchConsentGiven]);

  // The error banner sits mid-form, above the sticky button. After a confirm
  // dialog closes the person is looking at the bottom of the form, so a
  // failure there looked like nothing had happened at all.
  useEffect(() => {
    if (!state.error) return;
    requestAnimationFrame(() => {
      formRef.current
        ?.querySelector<HTMLElement>('[data-server-error="true"]')
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [state]);

  useEffect(() => {
    // Neither a duplicate warning nor a switch confirmation is a success —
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
      setAmountOverride(null);
      setPaidAtDate(today);
      setStartDateOverride(null);
      setRenewalMode("chain");
      setMethod("cash");
      setReference("");
      setAttempted(false);
      setTouched({});
      setIdempotencyKey(crypto.randomUUID());
      onSuccess?.();
    }
    if (wasPending.current && !pending) submitLock.current = false;
    wasPending.current = pending;
  }, [pending, state.error, state.duplicateSuspected, state.needsConfirmation, onSuccess, today]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    // One submission at a time, however it was triggered — button, Enter, or
    // a double click that lands before the button has re-rendered disabled.
    if (submitLock.current || pending) {
      e.preventDefault();
      return;
    }
    if (blockedByFrozen || Object.keys(errors).length > 0) {
      e.preventDefault();
      setAttempted(true);
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[data-invalid="true"]');
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
        first?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
      });
      return;
    }
    submitLock.current = true;
  }

  function confirmSwitch() {
    resubmitAfterConfirm.current = true;
    setSwitchConsent({ fingerprint: switchFingerprint, forState: state });
    setAnsweredState(state);
  }

  const toEnd = state.needsConfirmation ?? [];
  const toEndDays = totalUnusedDays(toEnd, context.todayIso);
  const firstName = context.memberName.split(" ")[0] || "This member";

  // ── Purpose options ──────────────────────────────────────────────────────
  const owingCount = owingTerms.length;
  const payExistingDetail = canPayExisting
    ? owingCount === 1
      ? selectedOwingTermDetail(owingTerms[0].outstandingMinor, money)
      : `${owingCount} memberships have a balance`
    : context.terms.length === 0
      ? "No membership yet"
      : "Fully paid — no balance due";

  const targetOptions: {
    value: PaymentTarget;
    title: string;
    detail: string;
    detailAccent?: boolean;
  }[] = [
    // Only while a balance is owed. Otherwise there is nothing to pay.
    ...(canPayExisting
      ? [
          {
            value: "current" as const,
            title: "Pay existing membership",
            detail: payExistingDetail,
            detailAccent: true,
          },
        ]
      : []),
    {
      value: "renew",
      title: context.terms.length === 0 ? "New membership" : "Renew / extend membership",
      detail: "",
    },
  ];

  const summary = buildPaymentSummary({
    target,
    renewalMode,
    currency,
    receivedMinor: receivedUsable,
    method,
    paidAtDate,
    reference,
    planName:
      target === "renew"
        ? isCustom
          ? customName.trim() || "Custom membership"
          : selectedPlan
            ? planChoiceLabel(selectedPlan.name, selectedPlan.groupName)
            : null
        : target === "current"
          ? (selectedOwingTerm?.planName ?? null)
          : null,
    period: target === "renew" ? { start: renewStart, end: renewEnd } : null,
    startsOnPaymentDate: !chaining && !startDateOverride,
    balanceMinor,
  });

  const planOptions = [
    ...context.plans.map((p) => ({
      value: p.id,
      label: planChoiceLabel(p.name, p.groupName),
      hint: `${p.durationDays} days`,
      trailingText: money(p.listPriceMinor),
    })),
    { value: CUSTOM_PLAN, label: "Custom membership", hint: "Set your own name, length and price" },
  ];

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="memberId" value={context.memberId} />
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />

      {/* ── Member (once) ──────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-2.5">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[14px] font-bold">{context.memberName}</span>
          <span className="truncate text-[11px] text-mute">
            {context.phone ? formatE164ForDisplay(context.phone) : "No phone"}
            {context.branchName ? ` · ${context.branchName}` : ""}
          </span>
        </span>
        {onChangeMember ? (
          <Button type="button" variant="text" size="sm" icon={RefreshIcon} onClick={onChangeMember}>
            Change
          </Button>
        ) : null}
      </div>

      {/* ── Current membership ─────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <Label>Current membership</Label>
        {current ? (
          <div className="flex items-start justify-between gap-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[13px] font-bold">
                {current.planName}
                {current.status === "frozen" ? " (frozen)" : ""}
              </span>
              <span className="text-[11.5px] text-mute">
                {formatIsoDateForDisplay(current.startDate)} – {formatIsoDateForDisplay(current.endDate)}
              </span>
            </span>
            <span className="flex flex-shrink-0 flex-col items-end gap-0.5 text-right">
              <span className="text-[13px] font-bold tabular-nums">
                {formatMinorTrimmed(current.agreedPriceMinor, current.currency)}
              </span>
              {current.outstandingMinor !== null ? (
                <span
                  className={`text-[11.5px] font-medium ${currentOwes ? "text-accent" : "text-mute"}`}
                >
                  {currentOwes
                    ? `${formatMinorTrimmed(current.outstandingMinor, current.currency)} remaining`
                    : "Fully paid"}
                </span>
              ) : null}
            </span>
          </div>
        ) : (
          <p className="text-[12px] text-mute">No membership running right now.</p>
        )}
        {context.pendingRenewal ? (
          <p className="text-[11.5px] leading-relaxed text-mute">
            A payment awaiting confirmation already holds{" "}
            <strong className="font-bold text-ink">{context.pendingRenewal.planName}</strong> from{" "}
            {formatIsoDateForDisplay(context.pendingRenewal.startDate)} to{" "}
            {formatIsoDateForDisplay(context.pendingRenewal.endDate)}. Anything renewed now starts after
            that.
          </p>
        ) : null}
      </div>

      {/* ── What is this payment for? (only when there is a real choice) ── */}
      {targetOptions.length > 1 ? (
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5">
          <Label>What is this payment for?</Label>
        </legend>
        <div className="flex flex-col divide-y divide-line border-[1.5px] border-line">
          {targetOptions.map((option) => {
            const checked = target === option.value;
            return (
              <label
                key={option.value}
                className={`flex min-h-[46px] flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 transition-colors cursor-pointer ${
                  checked ? "bg-sand/50" : "hover:bg-sand/30"
                }`}
              >
                <input
                  type="radio"
                  name="targetChoice"
                  checked={checked}
                  onChange={() => setTarget(option.value)}
                  className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="min-w-0 flex-1 basis-40 text-[12.5px] font-medium text-ink">{option.title}</span>
                {option.detail ? (
                  <span
                    className={`ml-auto text-right text-[11.5px] ${
                      option.detailAccent ? "font-medium text-accent" : "text-mute"
                    }`}
                  >
                    {option.detail}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </fieldset>
      ) : null}

      {/* ── Pay existing: which membership (only when there is a choice) ── */}
      {target === "current" ? (
        owingTerms.length > 1 ? (
          <div className="flex flex-col gap-1.5" data-invalid={shown("membership") ? "true" : undefined}>
            <Label>Which membership</Label>
            <Select
              name="subscriptionId"
              aria-label="Which membership"
              value={subscriptionId}
              onChange={setSubscriptionId}
              options={owingTerms.map((t) => ({
                value: t.id,
                label: `${t.planName} (${formatIsoDateForDisplay(t.startDate)} → ${formatIsoDateForDisplay(t.endDate)})`,
                hint:
                  t.outstandingMinor !== null && t.outstandingMinor > 0
                    ? `${formatMinorTrimmed(t.outstandingMinor, t.currency)} remaining`
                    : undefined,
              }))}
            />
            <FieldError message={shown("membership")} />
          </div>
        ) : (
          <input type="hidden" name="subscriptionId" value={subscriptionId} />
        )
      ) : null}

      {/* ── Renewal ────────────────────────────────────────────────────── */}
      {target === "renew" ? (
        <section className="flex flex-col gap-3 border-t border-line pt-4" aria-label="Renewal">
          <Label>Renewal</Label>

          {/* Renewing never pays off what is already owed: it adds a new
              period after the current one. Said here because picking Renew to
              clear a balance is the mistake that leaves a member owing for
              two periods instead of one. */}
          {currentOwes && current ? (
            <div className="flex flex-col gap-1.5 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
              <p className="text-[11.5px] leading-relaxed text-ink">
                {money(current.outstandingMinor ?? 0)} is still due on {current.planName}. Renewing adds a new
                period after it and does not pay that balance.
              </p>
              <button
                type="button"
                onClick={() => {
                  setTarget("current");
                  setSubscriptionId(current.id);
                }}
                className="w-fit text-[11.5px] font-bold text-accent underline underline-offset-2"
              >
                Pay the balance instead
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5" data-invalid={shown("package") ? "true" : undefined}>
            <span className="text-[12px] text-mute">Package</span>
            {/* The dropdown's own value is never submitted: a custom
                membership posts an empty planId, which is not a value the
                dropdown can hold. */}
            <SearchableSelect
              aria-label="Package"
              searchPlaceholder="Search plans or categories…"
              noResultsMessage="No matching plans."
              value={planId}
              onChange={setPlanId}
              invalid={!!shown("package")}
              options={planOptions}
            />
            <input type="hidden" name="planId" value={isCustom ? "" : planId} />
            <FieldError message={shown("package")} />
          </div>

          {isCustom ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="flex flex-col gap-1" data-invalid={shown("customName") ? "true" : undefined}>
                <input
                  name="planName"
                  aria-label="Membership name"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  onBlur={() => touch("customName")}
                  placeholder="Name *"
                  maxLength={MAX.label}
                  aria-invalid={!!shown("customName")}
                  className={fieldClass(!!shown("customName"))}
                />
                <FieldError message={shown("customName")} />
              </div>
              <div className="flex flex-col gap-1" data-invalid={shown("customDays") ? "true" : undefined}>
                <input
                  name="durationDays"
                  type="number"
                  min="1"
                  inputMode="numeric"
                  aria-label="Days"
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  onBlur={() => touch("customDays")}
                  placeholder="Days *"
                  aria-invalid={!!shown("customDays")}
                  className={fieldClass(!!shown("customDays"))}
                />
                <FieldError message={shown("customDays")} />
              </div>
              <div className="flex flex-col gap-1" data-invalid={shown("customPrice") ? "true" : undefined}>
                <input
                  name="membershipPriceRupees"
                  inputMode="decimal"
                  aria-label="Price in rupees"
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
                  onBlur={() => touch("customPrice")}
                  placeholder="Price (₹) *"
                  aria-invalid={!!shown("customPrice")}
                  className={fieldClass(!!shown("customPrice"))}
                />
                <FieldError message={shown("customPrice")} />
              </div>
            </div>
          ) : (
            <input type="hidden" name="membershipPriceRupees" value={rupees(membershipPriceMinor)} />
          )}

          {/* The exact period this buys, before anything is recorded. */}
          <div className="flex flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[12px] text-mute">Membership period</span>
              {renewEnd ? (
                <span className="text-right text-[13px] font-bold tabular-nums">
                  {formatIsoDateForDisplay(renewStart)} → {formatIsoDateForDisplay(renewEnd)}
                </span>
              ) : (
                <span className="text-[12px] text-mute">Pick a package to see the dates.</span>
              )}
            </div>
          </div>

          {/* With nothing running to chain onto (an expired member, or a new
              one) the person picks where the membership begins. Unlike the
              payment date this may be in the future — an upcoming membership
              is recorded now and starts on its own date. */}
          {!chaining ? (
            <div className="flex flex-col gap-1.5">
              <Label>Membership starts</Label>
              <DatePicker
                value={freshStart}
                onChange={(v) => setStartDateOverride(v || null)}
                max={addDaysToIsoDate(today, 366)}
                today={today}
                size="field"
                openUp
                ariaLabel="Membership start date"
              />
              <input type="hidden" name="startDate" value={freshStart} />
              <span className="text-[11.5px] text-mute">
                {startDateOverride && startDateOverride > today
                  ? "Upcoming membership — it begins on this date."
                  : "Defaults to the payment date. Pick a later date for an upcoming membership."}
              </span>
            </div>
          ) : null}

          {chaining ? (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-[40px] cursor-pointer items-start gap-2.5 py-1.5">
                <input
                  type="radio"
                  name="renewalModeChoice"
                  checked={renewalMode === "chain"}
                  onChange={() => setRenewalMode("chain")}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-[12.5px] font-medium text-ink">Start after current membership</span>
                  {renewalMode === "chain" && context.renewal.anchorEndDate ? (
                    <span className="text-[11.5px] text-mute">
                      Current membership remains active until{" "}
                      {formatIsoDateForDisplay(context.renewal.anchorEndDate)}.
                    </span>
                  ) : null}
                </span>
              </label>
              <label className="flex min-h-[40px] cursor-pointer items-start gap-2.5 py-1.5">
                <input
                  type="radio"
                  name="renewalModeChoice"
                  checked={renewalMode === "now"}
                  onChange={() => setRenewalMode("now")}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="text-[12.5px] font-medium text-ink">Switch immediately</span>
              </label>
            </div>
          ) : null}
          <input type="hidden" name="renewalMode" value={renewalMode} />

          {switchingNow && !switchLosesAnything ? (
            <p className="text-[11.5px] text-mute">
              The current membership ends today, so switching now loses no days.
            </p>
          ) : null}

          {switchingNow && switchLosesAnything ? (
            <div className="flex items-start gap-2.5 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
              <WarningIcon size={16} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden />
              <p className="text-[12px] leading-relaxed text-ink">
                <span className="font-bold">
                  {daysLost > 0
                    ? `Switching now will remove ${daysLost} remaining membership ${daysLost === 1 ? "day" : "days"}.`
                    : "Switching now will end the current membership today."}
                </span>{" "}
                <span className="text-mute">No refund or proration will be applied.</span>
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {blockedByFrozen ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          This member&apos;s membership is frozen. Unfreeze it first — a frozen membership&apos;s end date
          moves when it resumes, so a renewal queued behind it wouldn&apos;t line up.
        </p>
      ) : null}

      {/* ── Amount ─────────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-2.5 border-t border-line pt-4" aria-label="Amount">
        {target === "renew" && membershipPriceMinor > 0 ? (
          <>
            <FigureRow label={isCustom ? "Membership price" : "Package price"} value={money(membershipPriceMinor)} />
            {gstPercent !== null ? (
              <>
                <FigureRow label={`GST ${gstPercent}%`} value={money(gstAmountMinor)} />
                <FigureRow label="Total payable" value={money(membershipTotalMinor)} strong />
              </>
            ) : null}
          </>
        ) : null}
        {target === "current" && selectedOwingTerm?.outstandingMinor != null ? (
          <FigureRow label="Balance due" value={money(selectedOwingTerm.outstandingMinor)} strong />
        ) : null}

        <div className="flex flex-col gap-1.5" data-invalid={shown("amount") ? "true" : undefined}>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="payment-amount">Amount received</Label>
            <span
              className={`flex w-44 items-center border-[1.5px] bg-paper transition-colors focus-within:border-ink hover:border-mute3 ${
                shown("amount") ? "border-accent" : "border-line"
              }`}
            >
              <span className="pl-3 text-[15px] font-bold text-mute" aria-hidden>
                ₹
              </span>
              <input
                id="payment-amount"
                name="amountRupees"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmountOverride(e.target.value)}
                onBlur={() => touch("amount")}
                placeholder="0"
                aria-invalid={!!shown("amount")}
                aria-describedby={shown("amount") ? "payment-amount-error" : undefined}
                className="min-h-[44px] w-full min-w-0 bg-transparent px-2 py-2 text-right text-[17px] font-bold tabular-nums outline-none"
              />
            </span>
          </div>
          <FieldError id="payment-amount-error" message={shown("amount")} />
          {amountOverride !== null && suggestedAmountMinor && suggestedAmountMinor > 0 ? (
            <button
              type="button"
              onClick={() => setAmountOverride(null)}
              className="self-end text-[11.5px] font-medium text-accent underline-offset-4 hover:underline"
            >
              Use full {money(suggestedAmountMinor)}
            </button>
          ) : null}
        </div>

        {balanceMinor !== null ? (
          <FigureRow
            label={balanceMinor > 0 ? "Remaining balance" : "Balance after payment"}
            value={money(balanceMinor)}
            strong
            accent={balanceMinor > 0}
          />
        ) : null}
        {target === "renew" && balanceMinor !== null && balanceMinor > 0 ? (
          <p className="text-[11.5px] leading-relaxed text-mute">
            The membership is created in full; the rest can be recorded against it later.
          </p>
        ) : null}
      </section>
      {gstBreakdownApplies ? (
        <>
          <input type="hidden" name="gstBaseRupees" value={rupees(membershipPriceMinor)} />
          <input type="hidden" name="gstPercent" value={String(gstPercent)} />
          <input type="hidden" name="gstAmountRupees" value={rupees(gstAmountMinor)} />
        </>
      ) : null}

      {/* ── Method / date / reference ──────────────────────────────────── */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Payment details">
        <div className="flex flex-col gap-1.5" data-invalid={shown("method") ? "true" : undefined}>
          <Label>Payment method</Label>
          <Select
            name="method"
            aria-label="Payment method"
            value={method}
            onChange={(v) => {
              setMethod(v as PaymentMethodValue);
              // What was typed belongs to the previous method's reference.
              setReference("");
            }}
            options={PAYMENT_METHOD_OPTIONS}
          />
          <FieldError message={shown("method")} />
        </div>

        <div className="flex flex-col gap-1.5" data-invalid={shown("date") ? "true" : undefined}>
          <Label>Payment date</Label>
          <DatePicker
            value={paidAtDate}
            onChange={setPaidAtDate}
            max={today}
            today={today}
            size="field"
            openUp
            ariaLabel="Payment date"
          />
          <input type="hidden" name="paidAtDate" value={paidAtDate} />
          <FieldError message={shown("date")} />
        </div>

        {referenceRule.show ? (
          <div
            className="flex flex-col gap-1.5 sm:col-span-2"
            data-invalid={shown("reference") ? "true" : undefined}
          >
            <Label htmlFor="payment-reference">{referenceRule.label}</Label>
            <input
              id="payment-reference"
              name="reference"
              autoComplete="off"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              onBlur={() => touch("reference")}
              maxLength={MAX.line}
              aria-invalid={!!shown("reference")}
              className={fieldClass(!!shown("reference"))}
            />
            <FieldError message={shown("reference")} />
          </div>
        ) : null}
      </section>

      {/* ── Messages from the server ───────────────────────────────────── */}
      {state.error ? (
        <p
          role="alert"
          data-server-error="true"
          className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent"
        >
          {state.error}
        </p>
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
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12px] font-medium text-ink">This is a separate payment — record it</span>
          </label>
        </div>
      ) : null}

      {/* Only rendered after the matching warning is accepted. The server
          refuses to write without them, so a replayed request can't skip
          either check. */}
      {confirmedDuplicate ? <input type="hidden" name="confirmDuplicate" value="1" /> : null}
      {switchConsentGiven ? <input type="hidden" name="confirmSupersede" value="1" /> : null}

      {/* ── Final look ─────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-1 bg-sand/50 px-3 py-2.5" aria-label="Payment summary">
        <Label>Payment summary</Label>
        <p className="text-[15px] font-bold tabular-nums">{summary.headline}</p>
        <p className="text-[11.5px] text-mute">{summary.received}</p>
        {summary.lines.map((line, i) => (
          <p key={i} className={`text-[12px] ${i === 0 ? "mt-1 font-medium text-ink" : "text-mute"}`}>
            {line}
          </p>
        ))}
      </section>

      {/* Stays in reach on a phone while the form scrolls. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-paper px-4 py-3">
        <Button
          type="submit"
          variant="primary"
          fullWidth
          icon={CardIcon}
          disabled={blockedByFrozen || (!!state.duplicateSuspected && !confirmedDuplicate)}
          pending={pending}
          pendingLabel="Recording…"
          className="py-2 text-center leading-tight"
        >
          {state.duplicateSuspected
            ? "Record anyway"
            : ctaLabel({ target, renewalMode, receivedMinor: receivedUsable, currency })}
        </Button>
      </div>

      {/* Portalled: this form already lives inside a sheet, and a second
          `fixed` layer nested in the first would be positioned by its
          animation instead of by the screen. */}
      {switchDialogOpen && typeof document !== "undefined"
        ? createPortal(
            <ConfirmSheet
              open
              onClose={() => setAnsweredState(state)}
              eyebrow="Payment"
              title="Switch membership immediately?"
              confirmLabel="Confirm switch"
              pendingLabel="Switching…"
              cancelLabel="Cancel"
              icon={RefreshIcon}
              onConfirm={confirmSwitch}
            >
              <div className="flex flex-col gap-2.5">
                {toEnd.length === 1 ? (
                  <p>
                    {firstName} still has{" "}
                    <strong className="font-bold text-ink">{daysLabel(toEndDays)}</strong> remaining on{" "}
                    {toEnd[0].planName}.
                  </p>
                ) : (
                  <>
                    <p>
                      {firstName} still has{" "}
                      <strong className="font-bold text-ink">{daysLabel(toEndDays)}</strong> remaining
                      across {toEnd.length} memberships:
                    </p>
                    <ul className="flex flex-col gap-0.5">
                      {toEnd.map((t) => (
                        <li key={t.id} className="text-[12px]">
                          {t.planName}
                          {t.frozen ? " (frozen)" : ""} · {formatIsoDateForDisplay(t.startDate)} –{" "}
                          {formatIsoDateForDisplay(t.endDate)}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <p>
                  Switching now will end the existing membership today and the remaining days will be
                  lost. No refund or proration will be applied.
                </p>
              </div>
            </ConfirmSheet>,
            document.body,
          )
        : null}
    </form>
  );
}

function selectedOwingTermDetail(
  outstandingMinor: number | null,
  money: (minor: number) => string,
): string {
  return outstandingMinor !== null && outstandingMinor > 0
    ? `${money(outstandingMinor)} remaining`
    : "Has a balance";
}
