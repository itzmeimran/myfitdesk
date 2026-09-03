"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createMember } from "@/features/members/actions";
import { sellMembership } from "@/features/subscriptions/actions";
import { recordPayment } from "@/features/payments/actions";
import { addDaysToIsoDate, todayIsoDate } from "@/core/dates/add-days";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import type { PlanRow } from "@/features/subscriptions/queries";
import { Sheet } from "@/components/Sheet";

function formatIsoDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const METHODS = [
  { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "pay_later", label: "Pay later" },
] as const;

/** The design's 3-step "New member" sheet: details → plan & start →
 * payment, chaining createMember → sellMembership → recordPayment. Each
 * server action is called directly (not bound to a <form>), so — unlike
 * every other sheet in this app — this component has to call
 * router.refresh() itself after a successful step; form-bound actions get
 * that for free from Next, imperative calls don't. */
export function AddMemberWizard({
  plans,
  branches,
  defaultBranchId,
  compact = false,
}: {
  plans: PlanRow[];
  branches: { id: string; name: string }[];
  defaultBranchId: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [welcome, setWelcome] = useState(true);
  const [doneName, setDoneName] = useState("");

  const [memberId, setMemberId] = useState<string | null>(null);

  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [joiningFeeOn, setJoiningFeeOn] = useState(false);
  const [joiningFeeRupees, setJoiningFeeRupees] = useState("");
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null);
  const [soldPlanId, setSoldPlanId] = useState<string | null>(null);
  const [soldStartDate, setSoldStartDate] = useState<string | null>(null);

  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("upi");
  const [paid, setPaid] = useState(false);

  const selectedPlan = plans.find((p) => p.id === planId) ?? null;
  const previewEnd = selectedPlan ? addDaysToIsoDate(startDate, selectedPlan.duration_days - 1) : null;

  const planPriceMinor = selectedPlan?.list_price_minor ?? 0;
  const joiningFeeMinor = joiningFeeOn ? toMinorUnits(joiningFeeRupees) ?? 0 : 0;
  const totalMinor = planPriceMinor + joiningFeeMinor;
  const totalRupees = (totalMinor / 100).toFixed(2);
  const currency = selectedPlan?.currency ?? "INR";

  function reset() {
    setStep(1);
    setError(null);
    setFullName("");
    setPhone("");
    setEmail("");
    setBranchId(defaultBranchId);
    setWelcome(true);
    setMemberId(null);
    setPlanId("");
    setStartDate(todayIsoDate());
    setJoiningFeeOn(false);
    setJoiningFeeRupees("");
    setSubscriptionId(null);
    setSoldPlanId(null);
    setSoldStartDate(null);
    setMethod("upi");
    setPaid(false);
  }

  function close() {
    setOpen(false);
    reset();
  }

  async function handleDetailsNext() {
    const trimmedName = fullName.trim();
    if (!trimmedName || !phone.trim()) {
      setError("Enter a name and mobile number.");
      return;
    }
    if (memberId) {
      setStep(2);
      return;
    }
    const [firstName, ...rest] = trimmedName.split(/\s+/);
    const lastName = rest.join(" ");
    setPending(true);
    setError(null);
    const fd = new FormData();
    fd.set("firstName", firstName);
    fd.set("lastName", lastName);
    fd.set("phone", phone);
    fd.set("email", email);
    fd.set("branchId", branchId);
    const result = await createMember({ error: null }, fd);
    setPending(false);
    if (result.error || !result.memberId) {
      setError(result.error ?? "Couldn't add this member.");
      return;
    }
    setMemberId(result.memberId);
    setDoneName(trimmedName);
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
    if (joiningFeeOn && toMinorUnits(joiningFeeRupees.trim()) === null) {
      setError("Enter a valid joining fee amount.");
      return;
    }
    if (subscriptionId && soldPlanId === selectedPlan.id && soldStartDate === startDate) {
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
    setSoldPlanId(selectedPlan.id);
    setSoldStartDate(startDate);
    router.refresh();
    setStep(3);
  }

  function handlePayLater() {
    setPaid(false);
    setStep(4);
  }

  async function handleCollect() {
    if (method === "pay_later") {
      handlePayLater();
      return;
    }
    setPending(true);
    setError(null);
    const fd = new FormData();
    fd.set("memberId", memberId!);
    fd.set("subscriptionId", subscriptionId!);
    fd.set("amountRupees", totalRupees);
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
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Meera Joshi"
                className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
              />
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
            {branches.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Home branch</span>
                <div className="flex flex-wrap gap-1.5">
                  {branches.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBranchId(b.id)}
                      className={`min-h-[40px] flex-1 border-[1.5px] px-3 text-[11.5px] font-bold ${
                        branchId === b.id ? "border-ink bg-ink text-paper" : "border-line"
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[12.5px] font-bold">Send welcome message</span>
                <span className="text-[10.5px] text-mute">WhatsApp, opens after saving</span>
              </span>
              <div className="flex flex-shrink-0 items-center gap-0.5 rounded-full bg-sand p-0.5">
                <button
                  type="button"
                  onClick={() => setWelcome(true)}
                  aria-pressed={welcome}
                  className={`rounded-full border-[1.5px] px-3 py-2 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                    welcome ? "border-ink bg-paper text-ink" : "border-transparent text-mute2"
                  }`}
                >
                  On
                </button>
                <button
                  type="button"
                  onClick={() => setWelcome(false)}
                  aria-pressed={!welcome}
                  className={`rounded-full border-[1.5px] px-3 py-2 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                    !welcome ? "border-ink bg-paper text-ink" : "border-transparent text-mute2"
                  }`}
                >
                  Off
                </button>
              </div>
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
                    <span className="text-[12.5px] font-bold">{formatIsoDate(previewEnd)}</span>
                  </div>
                ) : null}
                <div className="flex items-center gap-3">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[12.5px] font-bold">Add joining fee</span>
                    <span className="text-[10.5px] text-mute">One-time, added to the first payment</span>
                  </span>
                  <div className="flex flex-shrink-0 items-center gap-0.5 rounded-full bg-sand p-0.5">
                    <button
                      type="button"
                      onClick={() => setJoiningFeeOn(true)}
                      aria-pressed={joiningFeeOn}
                      className={`rounded-full border-[1.5px] px-3 py-2 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                        joiningFeeOn ? "border-ink bg-paper text-ink" : "border-transparent text-mute2"
                      }`}
                    >
                      On
                    </button>
                    <button
                      type="button"
                      onClick={() => setJoiningFeeOn(false)}
                      aria-pressed={!joiningFeeOn}
                      className={`rounded-full border-[1.5px] px-3 py-2 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                        !joiningFeeOn ? "border-ink bg-paper text-ink" : "border-transparent text-mute2"
                      }`}
                    >
                      Off
                    </button>
                  </div>
                </div>
                {joiningFeeOn ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                      Joining fee (₹)
                    </span>
                    <input
                      value={joiningFeeRupees}
                      onChange={(e) => setJoiningFeeRupees(e.target.value)}
                      placeholder="e.g. 1500"
                      inputMode="decimal"
                      className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                    />
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2.5 bg-ink p-4 text-paper">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-hi">Amount due</span>
              <span className="font-display text-[28px] tracking-[-0.02em]">{formatMinor(totalMinor, currency)}</span>
              <div className="flex flex-col gap-1 border-t border-inkline pt-2.5 text-[12px]">
                <div className="flex items-center justify-between text-mute3">
                  <span>{selectedPlan?.name ?? "Plan"} plan</span>
                  <span>{formatMinor(planPriceMinor, currency)}</span>
                </div>
                {joiningFeeOn && joiningFeeMinor > 0 ? (
                  <div className="flex items-center justify-between text-mute3">
                    <span>Joining fee</span>
                    <span>{formatMinor(joiningFeeMinor, currency)}</span>
                  </div>
                ) : null}
              </div>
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
            <div className="flex flex-col gap-2 border-[1.5px] border-line p-3.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Summary</span>
              {[
                { k: "Name", v: fullName || "—" },
                { k: "Mobile", v: phone || "—" },
                { k: "Branch", v: branches.find((b) => b.id === branchId)?.name ?? "—" },
                {
                  k: "Plan",
                  v: selectedPlan ? `${selectedPlan.name} · ${formatMinor(planPriceMinor, currency)}` : "—",
                },
                {
                  k: "Period",
                  v: previewEnd ? `${formatIsoDate(startDate)} – ${formatIsoDate(previewEnd)}` : "—",
                },
              ].map((r) => (
                <div
                  key={r.k}
                  className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0 last:pb-0"
                >
                  <span className="text-[10.5px] text-mute">{r.k}</span>
                  <span className="text-right text-[12px] font-bold">{r.v}</span>
                </div>
              ))}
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
              className="flex-[2] bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              {pending ? "Saving…" : "Continue"}
            </button>
          ) : null}
          {step === 2 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handlePlanNext}
              className="flex-[2] bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              {pending ? "Saving…" : plans.length === 0 ? "Finish without a plan" : "Continue"}
            </button>
          ) : null}
          {step === 3 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handleCollect}
              className="flex-[2] bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              {pending
                ? "Collecting…"
                : method === "pay_later"
                  ? "Add member, collect later"
                  : `Collect ${formatMinor(totalMinor, currency)}`}
            </button>
          ) : null}
          {step === 4 ? (
            <button type="button" onClick={close} className="flex-1 bg-ink py-3 text-[13px] font-bold text-hi">
              Done
            </button>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
