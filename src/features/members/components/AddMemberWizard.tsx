"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createMember, replaceMemberAvatar } from "@/features/members/actions";
import { sellMembershipWithPayment, type SellMembershipWithPaymentState } from "@/features/subscriptions/sell-with-payment-actions";
import { addDaysToIsoDate, todayIsoDate } from "@/core/dates/add-days";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import type { PlanRow } from "@/features/subscriptions/queries";
import { Sheet } from "@/components/Sheet";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";
import { Toggle } from "@/components/Toggle";
import { Avatar } from "@/components/Avatar";
import { CameraCaptureSheet } from "@/components/CameraCaptureSheet";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddMemberIcon, UploadImageIcon, CameraIcon, ConfirmIcon, BackIcon, NextIcon, CardIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

function formatIsoDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "pay_later", label: "Pay later" },
] as const;

const emptyWithPaymentState: SellMembershipWithPaymentState = { error: null };

/**
 * The 3-step "New member" sheet: Basic info → Plan & start → Payment.
 * Step 1 only calls createMember — everything else is deferred to one
 * combined sellMembershipWithPayment call fired by the final "Collect"/"Add
 * member" action in step 3, so choosing a plan and stepping through the
 * wizard doesn't itself hit the network, and the whole flow is 2 server
 * round trips instead of 3 (see CLAUDE.md's Add-Member performance note).
 * Each server action is called directly (not bound to a <form>), so this
 * component calls router.refresh() itself after a successful step —
 * form-bound actions get that for free from Next, imperative calls don't —
 * and each of those calls is wrapped in try/catch/finally so a thrown error
 * (dropped connection, an unhandled server exception) always clears
 * `pending` and surfaces a message, instead of leaving the button stuck.
 */
export function AddMemberWizard({
  plans,
  branches,
  defaultBranchId,
  trainers,
  compact = false,
  prefillName = "",
  prefillPhone = "",
  hideTrigger = false,
  open: controlledOpen,
  onOpenChange,
  onCompleted,
}: {
  plans: PlanRow[];
  branches: { id: string; name: string }[];
  defaultBranchId: string;
  trainers: { id: string; name: string; branchId: string }[];
  compact?: boolean;
  /** Seeded into step 1 — used when this wizard is opened from somewhere
   * that already knows who is being added, e.g. the global Add-payment
   * flow's "no member found" state, which hands over whatever was typed
   * into its search box. */
  prefillName?: string;
  /** Bare local digits, no country prefix — PhoneInputIN owns the +91. */
  prefillPhone?: string;
  /** Renders no button of its own. The wizard is then driven entirely by
   * `open`/`onOpenChange`, so it can be embedded in another flow rather
   * than forked into a second copy of itself. */
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Fired once, with whatever the wizard actually achieved, when it
   * closes after creating a member. `paymentRecorded` is false when the
   * user chose "Pay later" — the caller can then carry on and collect. */
  onCompleted?: (result: {
    memberId: string;
    name: string;
    phone: string;
    paymentRecorded: boolean;
  }) => void;
}) {
  const router = useRouter();
  const [internalOpen, setInternalOpen] = useState(false);
  // Controlled when a parent passes `open`, self-managing otherwise — one
  // component either way, since forking it is exactly how the two would
  // drift apart.
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [fullName, setFullName] = useState(prefillName);
  const [phone, setPhone] = useState(prefillPhone);
  const [email, setEmail] = useState("");
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [doneName, setDoneName] = useState("");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarCameraOpen, setAvatarCameraOpen] = useState(false);

  const [memberId, setMemberId] = useState<string | null>(null);

  const [planId, setPlanId] = useState("");
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [trainerId, setTrainerId] = useState("");
  const [joiningFeeOn, setJoiningFeeOn] = useState(false);
  const [joiningFeeRupees, setJoiningFeeRupees] = useState("");
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null);

  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");
  const [paid, setPaid] = useState(false);

  const selectedPlan = plans.find((p) => p.id === planId) ?? null;
  const previewEnd = selectedPlan ? addDaysToIsoDate(startDate, selectedPlan.duration_days - 1) : null;
  const branchTrainers = trainers.filter((t) => t.branchId === branchId);

  const planPriceMinor = selectedPlan?.list_price_minor ?? 0;
  const joiningFeeMinor = joiningFeeOn ? toMinorUnits(joiningFeeRupees) ?? 0 : 0;
  const totalMinor = planPriceMinor + joiningFeeMinor;
  const totalRupees = (totalMinor / 100).toFixed(2);
  const currency = selectedPlan?.currency ?? "INR";

  function handleAvatarFile(file: File | null) {
    if (file) {
      // Fast feedback before the file is even attached to the form — the
      // server re-checks both authoritatively (replaceMemberAvatar,
      // features/members/actions.ts) regardless of what this catches.
      if (!file.type.startsWith("image/")) {
        setError("Choose an image file.");
        return;
      }
      if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
        setError(`Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
        return;
      }
    }
    setError(null);
    setAvatarFile(file);
    setAvatarPreviewUrl(file ? URL.createObjectURL(file) : null);
  }

  function handleAvatarFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    handleAvatarFile(file);
  }

  function reset() {
    setStep(1);
    setError(null);
    setFullName(prefillName);
    setPhone(prefillPhone);
    setEmail("");
    setBranchId(defaultBranchId);
    setAvatarFile(null);
    setAvatarPreviewUrl(null);
    setAvatarCameraOpen(false);
    setMemberId(null);
    setPlanId("");
    setStartDate(todayIsoDate());
    setTrainerId("");
    setJoiningFeeOn(false);
    setJoiningFeeRupees("");
    setSubscriptionId(null);
    setMethod("cash");
    setPaid(false);
  }

  function close() {
    // Report before resetting — `reset()` clears the very ids the caller
    // needs. Fired on the X as much as on "Done": a member created a moment
    // ago exists whether or not the wizard was seen through to the end.
    if (memberId && onCompleted) {
      onCompleted({ memberId, name: doneName || fullName.trim(), phone: phone.trim(), paymentRecorded: paid });
    }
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
    // Everything below is a network round trip, and this handler is called
    // directly from a click — not bound to a <form>, so React's own error
    // boundary never sees a rejection here. Without this try/catch, a
    // dropped connection or an unexpected server exception would leave the
    // promise rejected, skip every line after it (including
    // setPending(false)), and strand the button on "Saving…" forever with no
    // explanation — exactly the "stuck on the final step" symptom this
    // guards against. `finally` is what guarantees pending always clears.
    try {
      const fd = new FormData();
      fd.set("firstName", firstName);
      fd.set("lastName", lastName);
      fd.set("phone", phone);
      fd.set("email", email);
      fd.set("branchId", branchId);
      const result = await createMember({ error: null }, fd);
      if (result.error || !result.memberId) {
        setError(result.error ?? "Couldn't add this member.");
        return;
      }
      setMemberId(result.memberId);
      // Uploaded only now that a real memberId exists (replaceMemberAvatar
      // needs one, for both the storage path and the ownership check) — the
      // file was already picked and previewed locally in step 1, this is
      // just the deferred network part. The member was already created
      // successfully above, so a failed photo upload is surfaced without
      // discarding that — they can still add/retry a photo from Edit member.
      if (avatarFile) {
        const avatarFormData = new FormData();
        avatarFormData.set("file", avatarFile);
        const avatarResult = await replaceMemberAvatar(result.memberId, avatarFormData);
        if (avatarResult.error) {
          setError(avatarResult.error);
        }
      }
      setDoneName(trimmedName);
      router.refresh();
      setStep(2);
    } catch {
      setError("Couldn't add this member — check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  function handlePlanContinue() {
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
    setError(null);
    setStep(3);
  }

  async function handleCollect() {
    if (!selectedPlan) {
      // No plan was ever chosen (plans.length === 0 branch) — nothing to
      // sell, the member alone is the whole flow.
      setStep(4);
      return;
    }
    setPending(true);
    setError(null);
    // Same reasoning as handleDetailsNext above: this is an imperative
    // network call with no surrounding <form>, so a thrown error (dropped
    // connection, an unhandled server exception) has to be caught here or
    // the "Collecting…" button never recovers — and since this one call is
    // what creates both the membership and the payment, a failure this
    // early is exactly why a member could end up with neither.
    try {
      const fd = new FormData();
      fd.set("memberId", memberId!);
      fd.set("planId", selectedPlan.id);
      fd.set("startDate", startDate);
      fd.set("priceRupees", (selectedPlan.list_price_minor / 100).toFixed(2));
      if (trainerId) fd.set("trainerId", trainerId);
      if (method !== "pay_later") {
        fd.set("paymentMethod", method);
        fd.set("amountRupees", totalRupees);
      }
      const result = await sellMembershipWithPayment(emptyWithPaymentState, fd);
      if (result.error) {
        setError(result.error);
        return;
      }
      setSubscriptionId(result.subscriptionId ?? null);
      setPaid(!!result.paymentRecorded);
      router.refresh();
      setStep(4);
    } catch {
      setError("Couldn't record the membership/payment — check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {hideTrigger ? null : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={compact ? "Add member" : undefined}
          className={
            compact
              ? "press-scale flex h-11 w-11 flex-shrink-0 items-center justify-center border-none bg-ink text-hi transition hover:bg-accent hover:text-paper"
              : "press-scale flex flex-shrink-0 items-center justify-center gap-2 border-none bg-ink px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-hi"
          }
        >
          <AddMemberIcon size={compact ? ICON_SIZE.nav : ICON_SIZE.button} aria-hidden />
          {compact ? null : "Add member"}
        </button>
      )}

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
            <div className="flex items-center gap-3">
              <Avatar url={avatarPreviewUrl} name={fullName || "?"} size={52} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <button
                  type="button"
                  onClick={() => setAvatarCameraOpen(true)}
                  className="flex items-center gap-2 text-[11.5px] font-bold text-accent"
                >
                  <CameraIcon size={ICON_SIZE.button} aria-hidden />
                  Take photo
                </button>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="flex items-center gap-2 text-[11.5px] font-bold text-accent"
                >
                  <UploadImageIcon size={ICON_SIZE.button} aria-hidden />
                  {avatarPreviewUrl ? "Change photo" : "Upload photo"}
                </button>
              </div>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarFileChange}
              />
              <CameraCaptureSheet
                open={avatarCameraOpen}
                onClose={() => setAvatarCameraOpen(false)}
                onCapture={handleAvatarFile}
              />
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                Full name
                <RequiredMark />
              </span>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Meera Joshi"
                className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                Mobile number
                <RequiredMark />
              </span>
              <PhoneInputIN name="phone" value={phone} onChange={setPhone} />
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
          </div>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-3">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
              Choose a plan
              {plans.length > 0 ? <RequiredMark /> : null}
            </span>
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

                {branchTrainers.length > 0 ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                      Trainer <span className="font-normal normal-case tracking-normal text-mute">— optional, for personal coaching</span>
                    </span>
                    <select
                      value={trainerId}
                      onChange={(e) => setTrainerId(e.target.value)}
                      className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                    >
                      <option value="">No trainer</option>
                      {branchTrainers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <div className="flex items-center gap-3">
                  <Toggle
                    checked={joiningFeeOn}
                    onChange={setJoiningFeeOn}
                    label="Add joining fee"
                    hint="One-time, added to the first payment"
                  />
                </div>
                {joiningFeeOn ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                      Joining fee (₹)
                      <RequiredMark />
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
                { k: "Mobile", v: phone ? `+91 ${phone}` : "—" },
                { k: "Branch", v: branches.find((b) => b.id === branchId)?.name ?? "—" },
                {
                  k: "Plan",
                  v: selectedPlan ? `${selectedPlan.name} · ${formatMinor(planPriceMinor, currency)}` : "—",
                },
                {
                  k: "Period",
                  v: previewEnd ? `${formatIsoDate(startDate)} – ${formatIsoDate(previewEnd)}` : "—",
                },
                ...(trainerId
                  ? [{ k: "Trainer", v: branchTrainers.find((t) => t.id === trainerId)?.name ?? "—" }]
                  : []),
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
          <div className="scale-in flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex h-14 w-14 items-center justify-center bg-hi text-ink">
              <ConfirmIcon size={26} aria-hidden />
            </span>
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
              className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
            >
              <BackIcon size={ICON_SIZE.button} aria-hidden />
              Back
            </button>
          ) : null}
          {step === 1 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handleDetailsNext}
              className="flex flex-[2] items-center justify-center bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              <ButtonLabel icon={NextIcon} pending={pending}>
                {pending ? "Saving…" : "Continue"}
              </ButtonLabel>
            </button>
          ) : null}
          {step === 2 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handlePlanContinue}
              className="flex flex-[2] items-center justify-center bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              <ButtonLabel icon={NextIcon} pending={pending}>
                {plans.length === 0 ? "Finish without a plan" : "Continue"}
              </ButtonLabel>
            </button>
          ) : null}
          {step === 3 ? (
            <button
              type="button"
              disabled={pending}
              onClick={handleCollect}
              className="flex flex-[2] items-center justify-center bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
            >
              <ButtonLabel
                icon={method === "pay_later" ? AddMemberIcon : CardIcon}
                pending={pending}
              >
                {pending
                  ? "Collecting…"
                  : method === "pay_later"
                    ? "Add member, collect later"
                    : `Collect ${formatMinor(totalMinor, currency)}`}
              </ButtonLabel>
            </button>
          ) : null}
          {step === 4 ? (
            <button
              type="button"
              onClick={close}
              className="flex flex-1 items-center justify-center gap-2 bg-ink py-3 text-[13px] font-bold text-hi"
            >
              <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
              Done
            </button>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
