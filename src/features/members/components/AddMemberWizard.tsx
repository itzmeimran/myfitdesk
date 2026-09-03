"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createMember } from "@/features/members/actions";
import { sellMembership } from "@/features/subscriptions/actions";
import { recordPayment } from "@/features/payments/actions";
import { addDaysToIsoDate, todayIsoDate } from "@/core/dates/add-days";
import { formatMinor } from "@/core/money/format";
import type { PlanRow } from "@/features/subscriptions/queries";
import { Sheet } from "@/components/Sheet";

const METHODS = [
  { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
] as const;

/** The design's 3-step "New member" sheet: details → plan & start →
 * payment, chaining createMember → sellMembership → recordPayment. Each
 * server action is called directly (not bound to a <form>), so — unlike
 * every other sheet in this app — this component has to call
 * router.refresh() itself after a successful step; form-bound actions get
 * that for free from Next, imperative calls don't. */
export function AddMemberWizard({ plans, compact = false }: { plans: PlanRow[]; compact?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [welcome, setWelcome] = useState(true);
  const [doneName, setDoneName] = useState("");

  const [memberId, setMemberId] = useState<string | null>(null);

  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null);

  const [amountRupees, setAmountRupees] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("upi");
  const [paid, setPaid] = useState(false);

  const selectedPlan = plans.find((p) => p.id === planId) ?? null;
  const previewEnd = selectedPlan ? addDaysToIsoDate(startDate, selectedPlan.duration_days - 1) : null;

  function reset() {
    setStep(1);
    setError(null);
    setFirstName("");
    setLastName("");
    setPhone("");
    setEmail("");
    setWelcome(true);
    setMemberId(null);
    setPlanId("");
    setStartDate(todayIsoDate());
    setSubscriptionId(null);
    setAmountRupees("");
    setMethod("upi");
    setPaid(false);
  }

  function close() {
    setOpen(false);
    reset();
  }

  async function handleDetailsNext() {
    if (!firstName.trim() || !phone.trim()) {
      setError("Enter a name and mobile number.");
      return;
    }
    if (memberId) {
      setStep(2);
      return;
    }
    setPending(true);
    setError(null);
    const fd = new FormData();
    fd.set("firstName", firstName);
    fd.set("lastName", lastName);
    fd.set("phone", phone);
    fd.set("email", email);
    const result = await createMember({ error: null }, fd);
    setPending(false);
    if (result.error || !result.memberId) {
      setError(result.error ?? "Couldn't add this member.");
      return;
    }
    setMemberId(result.memberId);
    setDoneName(`${firstName} ${lastName}`.trim());
    router.refresh();
    if (welcome && phone.trim()) {
      const digits = phone.replace(/[^0-9]/g, "");
      const text = `Hi ${firstName}, welcome! We'll share your plan and payment details shortly.`;
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    }
    setStep(2);
  }

  async function handlePlanNext() {
    if (plans.length === 0) {
      setStep(4);
      return;
    }
    if (!selectedPlan) {
      setError("Choose a plan.");
      return;
    }
    if (subscriptionId) {
      setStep(3);
      return;
    }
    setPending(true);
    setError(null);
    const fd = new FormData();
    fd.set("memberId", memberId!);
    fd.set("planId", selectedPlan.id);
    fd.set("startDate", startDate);
    fd.set("priceRupees", (selectedPlan.list_price_minor / 100).toFixed(2));
    const result = await sellMembership({ error: null }, fd);
    setPending(false);
    if (result.error || !result.subscriptionId) {
      setError(result.error ?? "Couldn't sell this membership.");
      return;
    }
    setSubscriptionId(result.subscriptionId);
    setAmountRupees((selectedPlan.list_price_minor / 100).toFixed(2));
    router.refresh();
    setStep(3);
  }

  async function handleCollect() {
    setPending(true);
    setError(null);
    const fd = new FormData();
    fd.set("memberId", memberId!);
    fd.set("subscriptionId", subscriptionId!);
    fd.set("amountRupees", amountRupees);
    fd.set("method", method);
    const result = await recordPayment({ error: null }, fd);
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setPaid(true);
    router.refresh();
    setStep(4);
  }

  function handlePayLater() {
    setPaid(false);
    setStep(4);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={compact ? "Add member" : undefined}
        className={
          compact
            ? "flex h-11 w-11 flex-shrink-0 items-center justify-center border-none bg-ink text-[17px] font-bold text-hi transition hover:bg-accent hover:text-paper"
            : "flex-shrink-0 border-none bg-ink px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-hi"
        }
      >
        {compact ? "+" : "+ Add member"}
      </button>

      <Sheet
        open={open}
        onClose={close}
        eyebrow={`New member · step ${step === 4 ? 3 : step} of 3`}
        title={
          step === 1 ? "Member details" : step === 2 ? "Plan & start" : step === 3 ? "Payment" : "Done"
        }
      >
        <div className="flex gap-1.5">
          {[1, 2, 3].map((s) => (
            <span key={s} className={`h-1 flex-1 ${step >= s ? "bg-ink" : "bg-line"}`} />
          ))}
        </div>

        {step === 1 ? (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Full name</span>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="First name"
                  className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                />
                <input
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Last name (optional)"
                  className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                />
              </div>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Mobile number</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10 digits"
                className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                Email <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
              </span>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="for receipts"
                className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
              />
            </label>
            <div className="flex items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[12.5px] font-bold">Send welcome message</span>
                <span className="text-[10.5px] text-mute">WhatsApp, opens after saving</span>
              </span>
              <button
                type="button"
                onClick={() => setWelcome((v) => !v)}
                className={`min-h-[32px] flex-shrink-0 border-[1.5px] px-3 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                  welcome ? "border-ink bg-ink text-paper" : "border-line text-mute"
                }`}
              >
                {welcome ? "On" : "Off"}
              </button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-3">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Choose a plan</span>
            <div className="flex flex-col gap-1.5">
              {plans.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPlanId(p.id)}
                  className={`flex items-center gap-3 border-[1.5px] px-3.5 py-2.5 text-left ${
                    p.id === planId ? "border-ink bg-ink text-paper" : "border-line"
                  }`}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[13px] font-bold">{p.name}</span>
                    <span className={`text-[10.5px] ${p.id === planId ? "text-mute3" : "text-mute"}`}>
                      {p.duration_days} days
                    </span>
                  </span>
                  <span className="font-display text-[15px] tracking-[-0.02em]">
                    {formatMinor(p.list_price_minor, p.currency)}
                  </span>
                </button>
              ))}
              {plans.length === 0 ? (
                <p className="border-[1.5px] border-line px-3.5 py-4 text-center text-[12px] text-mute">
                  No active plans yet — add one from Plans, or come back to sell a membership later.
                </p>
              ) : null}
            </div>
            {plans.length > 0 ? (
              <>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Start date</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                  />
                </label>
                {previewEnd ? (
                  <div className="flex items-baseline justify-between bg-sand px-3 py-2.5">
                    <span className="text-[11px] text-mute">Membership ends</span>
                    <span className="text-[12.5px] font-bold">{previewEnd}</span>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2.5 bg-ink p-4 text-paper">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-hi">Amount due</span>
              <span className="font-display text-[28px] tracking-[-0.02em]">₹{amountRupees || "0"}</span>
              <input
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="border-[1.5px] border-inkline bg-transparent px-3 py-2 text-[13px] text-paper outline-none focus:border-hi"
              />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Payment mode</span>
              <div className="flex flex-wrap gap-1.5">
                {METHODS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setMethod(m.value)}
                    className={`min-h-[40px] border-[1.5px] px-3.5 text-[11.5px] font-bold ${
                      method === m.value ? "border-ink bg-ink text-paper" : "border-line"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex h-14 w-14 items-center justify-center bg-hi text-2xl text-ink">✓</span>
            <span className="font-display text-lg">{doneName || "Member"} is in</span>
            <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute">
              {subscriptionId
                ? paid
                  ? "Membership sold and payment recorded."
                  : "Membership sold — payment still pending."
                : "Member added — sell them a membership any time from their profile."}
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {error}
          </p>
        ) : null}

        <div className="flex gap-2">
          {step > 1 && step < 4 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="flex-1 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
            >
              Back
            </button>
          ) : null}
          {step === 1 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handleDetailsNext}
              className="flex-[2] bg-ink py-3 text-[13px] font-bold text-hi disabled:opacity-60"
            >
              {pending ? "Saving…" : "Continue"}
            </button>
          ) : null}
          {step === 2 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handlePlanNext}
              className="flex-[2] bg-ink py-3 text-[13px] font-bold text-hi disabled:opacity-60"
            >
              {pending ? "Saving…" : plans.length === 0 ? "Finish without a plan" : "Continue"}
            </button>
          ) : null}
          {step === 3 ? (
            <>
              <button
                type="button"
                onClick={handlePayLater}
                className="flex-1 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
              >
                Pay later
              </button>
              <button
                type="button"
                disabled={pending || !amountRupees}
                onClick={handleCollect}
                className="flex-[2] bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
              >
                {pending ? "Collecting…" : `Collect ₹${amountRupees || "0"}`}
              </button>
            </>
          ) : null}
          {step === 4 ? (
            <button type="button" onClick={close} className="flex-1 bg-hi py-3 text-[13px] font-bold text-ink">
              Done
            </button>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
