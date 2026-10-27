"use client";
import { Button } from "@/components/Button";
import { ButtonLabel } from "@/components/ButtonLabel";
import { Select } from "@/components/Select";
import { SearchableSelect } from "@/components/SearchableSelect";


import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createMember, replaceMemberAvatar, replaceMemberIdCard } from "@/features/members/actions";
import { getMemberEnrollmentPanelAction, requestMemberEnrollment } from "@/features/smart-access/actions";
import { DeviceEnrollmentSection } from "@/features/smart-access/components/DeviceEnrollmentSection";
import { EnrollmentButtons } from "@/features/smart-access/components/EnrollmentButtons";
import type { CredentialKey, EnrollmentPanelData } from "@/features/smart-access/enrollment-panel";
import { startEnrollment } from "@/features/smart-access/start-enrollment";
import {
  sellMembershipWithPayment,
  type SellMembershipWithPaymentState,
} from "@/features/subscriptions/sell-with-payment-actions";
import { todayIsoDate } from "@/core/dates/add-days";
import { termEndDate } from "@/core/membership/renewal";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import type { PlanRow } from "@/features/subscriptions/queries";
import { planChoiceLabel } from "@/features/subscriptions/plan-label";
import { DatePicker } from "@/components/DatePicker";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";
import { Toggle } from "@/components/Toggle";
import { Avatar } from "@/components/Avatar";
import { CameraCaptureSheet } from "@/components/CameraCaptureSheet";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL, ID_CARD_ACCEPT } from "@/core/storage/avatar-limits";
import {
  AddMemberIcon,
  ConfirmIcon,
  UploadImageIcon,
  CameraIcon,
  CardIcon,
  CancelIcon,
  MembersIcon,
  MaleIcon,
  FemaleIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { MAX, RANGE } from "@/core/validation/limits";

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
] as const;

const emptyWithPaymentState: SellMembershipWithPaymentState = { error: null };

export type AddMemberResult = {
  memberId: string;
  name: string;
  phone: string;
  paymentRecorded: boolean;
};

/** Which field a validation message belongs to, so the offending input can
 * be outlined and focused instead of only naming the problem in a banner at
 * the bottom of a long page. */
type FieldKey = "fullName" | "phone" | "planId" | "joiningFee" | "customName" | "customDays" | "customPrice";

/** The plan picker's "Custom membership" entry. Never a real plan id: choosing it
 * reveals name / duration / price fields and sells without a saved plan. */
const CUSTOM_PLAN = "__custom__";

const inputClass =
  "w-full border-[1.5px] bg-paper px-3 py-2.5 text-[13px] outline-none transition-colors focus:border-ink";

function fieldClass(invalid: boolean): string {
  return `${inputClass} ${invalid ? "border-accent" : "border-line"}`;
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3.5 border-[1.5px] border-line bg-paper p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-[15px] tracking-[-0.02em]">{title}</h2>
        {hint ? <p className="text-[11px] leading-relaxed text-mute">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function FieldLabel({
  children,
  required,
  optional,
}: {
  children: React.ReactNode;
  required?: boolean;
  optional?: string;
}) {
  return (
    <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
      {children}
      {required ? <RequiredMark /> : null}
      {optional ? (
        <span className="font-normal normal-case tracking-normal text-mute"> — {optional}</span>
      ) : null}
    </span>
  );
}

/**
 * The single-page "New member" form — Personal / Contact / Membership /
 * Payment as sections of one page, replacing the old 3-step
 * `AddMemberWizard` sheet. Every field, validation, conditional and server
 * call the wizard had is preserved verbatim; only the navigation between
 * them is gone.
 *
 * Submission is still two server round trips, in the same order and with the
 * same failure semantics as before:
 *   1. `createMember` (+ `replaceMemberAvatar`, which needs a real member id
 *      before it can upload) — the member exists after this, so a later
 *      failure never discards them and a retry reuses `memberId` rather than
 *      creating a duplicate.
 *   2. `sellMembershipWithPayment` — one combined call that sells the
 *      membership and records the payment when a plan is available.
 * Each action is called imperatively rather than bound to a `<form action>`,
 * so this component calls `router.refresh()` itself and wraps every call in
 * try/catch/finally — a thrown error (dropped connection, unhandled server
 * exception) must always clear `pending` instead of stranding the button.
 */
export function AddMemberForm({
  plans,
  branches,
  defaultBranchId,
  trainers,
  variant = "page",
  branchSuffix = "",
  prefillName = "",
  prefillPhone = "",
  prefillEmail = "",
  prefillGender = null,
  prefillPlanId = "",
  smartAccessActive = false,
  timeZone = "Asia/Kolkata",
  onCompleted,
  onCancel,
}: {
  plans: PlanRow[];
  branches: { id: string; name: string }[];
  defaultBranchId: string;
  trainers: { id: string; name: string; branchId: string }[];
  /** `page` renders its own heading, cancel link and success screen;
   * `sheet` renders the sections only, for embedding in an existing Sheet
   * (the global Add-payment flow's "add this member first" detour). */
  variant?: "page" | "sheet";
  /** `?branch=…` carried onto the page variant's own links. */
  branchSuffix?: string;
  prefillName?: string;
  /** Bare local digits, no country prefix — PhoneInputIN owns the +91. */
  prefillPhone?: string;
  prefillEmail?: string;
  /** Converting a lead that already recorded a gender shouldn't ask again. */
  prefillGender?: "male" | "female" | null;
  /** A lead's "interested plan" carried into the membership step — silently
   * ignored if it isn't one of this branch's own `plans` (a different
   * branch/group's plan, or one since archived). */
  prefillPlanId?: string;
  /** Smart Access is active for this gym: show the optional eSSL enrollment
   * ID field. The server re-checks activation before saving it. */
  smartAccessActive?: boolean;
  /** The branch's timezone, for the dates the device enrollment status shows. */
  timeZone?: string;
  /** Fired once the flow succeeds, with whatever it actually achieved.
   * `paymentRecorded` is false when no plan was available to sell. */
  onCompleted?: (result: AddMemberResult) => void;
  /** Sheet variant only: the user backed out. Carries the member if one was
   * already created — a member created a moment ago exists whether or not
   * the rest of the form was seen through. */
  onCancel?: (created: AddMemberResult | null) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<FieldKey | null>(null);

  const [fullName, setFullName] = useState(prefillName);
  const [phone, setPhone] = useState(prefillPhone);
  const [email, setEmail] = useState(prefillEmail);
  const [gender, setGender] = useState<"male" | "female" | null>(prefillGender);
  // Device enrollment (page variant, Smart Access active): what to start on the device the
  // moment the member is saved, and what came back.
  const [enrollFace, setEnrollFace] = useState(false);
  const [enrollFingerprint, setEnrollFingerprint] = useState(false);
  const [enrollCard, setEnrollCard] = useState(false);
  const [enrollPanel, setEnrollPanel] = useState<EnrollmentPanelData | null>(null);
  const [enrollNote, setEnrollNote] = useState<string | null>(null);
  const [enrollWaiting, setEnrollWaiting] = useState<CredentialKey[]>([]);
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  // True only once the photo was actually saved to the member, so the success
  // screen never shows a photo that failed to upload.
  const [avatarSaved, setAvatarSaved] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarCameraOpen, setAvatarCameraOpen] = useState(false);

  const [idCardFile, setIdCardFile] = useState<File | null>(null);
  const [idCardName, setIdCardName] = useState<string | null>(null);
  const idCardInputRef = useRef<HTMLInputElement>(null);

  const [memberId, setMemberId] = useState<string | null>(null);
  const [doneName, setDoneName] = useState("");

  const [planId, setPlanId] = useState(() => (plans.some((p) => p.id === prefillPlanId) ? prefillPlanId : ""));
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [trainerId, setTrainerId] = useState("");
  const [joiningFeeOn, setJoiningFeeOn] = useState(false);
  const [joiningFeeRupees, setJoiningFeeRupees] = useState("");
  // Only rendered, validated and sent while "Custom membership" is the choice.
  const [customName, setCustomName] = useState("");
  const [customDays, setCustomDays] = useState("");
  const [customPrice, setCustomPrice] = useState("");

  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");
  // One key per member being added: a retry of the same submission replays,
  // but "Add another member" must mint a new one (resetForAnother) or the
  // server refuses the next sale as "a different or voided payment".
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState(() => crypto.randomUUID());

  const [done, setDone] = useState<null | { subscriptionId: string | null; paid: boolean }>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const joiningFeeRef = useRef<HTMLInputElement>(null);
  const customNameRef = useRef<HTMLInputElement>(null);
  const customDaysRef = useRef<HTMLInputElement>(null);
  const customPriceRef = useRef<HTMLInputElement>(null);

  const isCustom = planId === CUSTOM_PLAN;
  // A saved plan only: the custom entry is not one.
  const selectedPlan = plans.find((p) => p.id === planId) ?? null;
  const hasMembership = selectedPlan !== null || isCustom;
  const customDaysNum = /^\d+$/.test(customDays.trim()) ? Number(customDays.trim()) : null;
  const customDaysValid =
    customDaysNum !== null && customDaysNum >= RANGE.durationDays.min && customDaysNum <= RANGE.durationDays.max;
  const customPriceMinor = toMinorUnits(customPrice.trim());
  const durationDays = selectedPlan ? selectedPlan.duration_days : isCustom && customDaysValid ? customDaysNum : null;
  const previewEnd = durationDays ? termEndDate(startDate, durationDays) : null;
  const branchTrainers = trainers.filter((t) => t.branchId === branchId);

  const planPriceMinor = selectedPlan ? selectedPlan.list_price_minor : isCustom ? Math.max(0, customPriceMinor ?? 0) : 0;
  const joiningFeeMinor = joiningFeeOn ? (toMinorUnits(joiningFeeRupees) ?? 0) : 0;
  const totalMinor = planPriceMinor + joiningFeeMinor;
  const totalRupees = (totalMinor / 100).toFixed(2);
  const currency = selectedPlan?.currency ?? plans[0]?.currency ?? "INR";
  const membershipLabel = selectedPlan
    ? planChoiceLabel(selectedPlan.name, selectedPlan.group_name)
    : isCustom
      ? customName.trim() || "Custom membership"
      : null;
  const hasPlans = plans.length > 0;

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

  function handleIdCardFile(file: File | null) {
    if (file) {
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (!isPdf && !file.type.startsWith("image/")) {
        setError("Choose a JPG, PNG or PDF file.");
        return;
      }
      if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
        setError(`File size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
        return;
      }
    }
    setError(null);
    setIdCardFile(file);
    setIdCardName(file ? file.name : null);
  }

  function handleIdCardFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    handleIdCardFile(file);
  }

  function fail(field: FieldKey, message: string) {
    setError(message);
    setInvalidField(field);
    const target =
      field === "fullName"
        ? nameRef.current
        : field === "phone"
          ? phoneRef.current
          : field === "planId"
            ? planRef.current
            : field === "customName"
              ? customNameRef.current
              : field === "customDays"
                ? customDaysRef.current
                : field === "customPrice"
                  ? customPriceRef.current
                  : joiningFeeRef.current;
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
    if (field === "planId") planRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  function currentResult(paymentRecorded: boolean): AddMemberResult | null {
    if (!memberId) return null;
    return {
      memberId,
      name: doneName || fullName.trim(),
      phone: phone.trim(),
      paymentRecorded,
    };
  }

  function resetForAnother() {
    setError(null);
    setInvalidField(null);
    setFullName("");
    setPhone("");
    setEmail("");
    setGender(null);
    setEnrollFace(false);
    setEnrollFingerprint(false);
    setEnrollCard(false);
    setEnrollPanel(null);
    setEnrollNote(null);
    setEnrollWaiting([]);
    setBranchId(defaultBranchId);
    setAvatarFile(null);
    setAvatarPreviewUrl(null);
    setAvatarSaved(false);
    setAvatarCameraOpen(false);
    setIdCardFile(null);
    setIdCardName(null);
    setMemberId(null);
    setDoneName("");
    setPlanId("");
    setCustomName("");
    setCustomDays("");
    setCustomPrice("");
    setStartDate(todayIsoDate());
    setTrainerId("");
    setJoiningFeeOn(false);
    setJoiningFeeRupees("");
    setMethod("cash");
    setPaymentIdempotencyKey(crypto.randomUUID());
    setDone(null);
  }

  /** Asks the default device to enroll what was switched on, and keeps what came back for the success screen. */
  async function startDeviceEnrollment(newMemberId: string) {
    const wanted: CredentialKey[] = [...(enrollFace ? (["face"] as const) : []), ...(enrollFingerprint ? (["fingerprint"] as const) : []), ...(enrollCard ? (["card"] as const) : [])];
    const result = await startEnrollment(
      { panel: getMemberEnrollmentPanelAction, request: requestMemberEnrollment },
      newMemberId,
      wanted,
    );
    setEnrollPanel(result.panel);
    setEnrollNote(result.note);
    setEnrollWaiting(result.waiting);
  }

  /**
   * One submit for the whole page. Validates every section up front — the
   * same rules the wizard enforced at each step boundary — then runs the two
   * server calls in order.
   */
  async function handleSubmit() {
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      fail("fullName", "Enter a name and mobile number.");
      return;
    }
    if (!phone.trim()) {
      fail("phone", "Enter a name and mobile number.");
      return;
    }
    if (hasPlans && !hasMembership) {
      fail("planId", "Choose a plan.");
      return;
    }
    if (isCustom) {
      if (!customName.trim()) {
        fail("customName", "Name this membership.");
        return;
      }
      if (!customDaysValid) {
        fail("customDays", `Enter how many days it runs for (${RANGE.durationDays.min}-${RANGE.durationDays.max}).`);
        return;
      }
      if (customPriceMinor === null || customPriceMinor <= 0) {
        fail("customPrice", "Enter the price the member is paying.");
        return;
      }
    }
    if (hasPlans && joiningFeeOn && toMinorUnits(joiningFeeRupees.trim()) === null) {
      fail("joiningFee", "Enter a valid joining fee amount.");
      return;
    }

    setError(null);
    setInvalidField(null);
    setPending(true);
    try {
      // Step 1 of the old wizard. Skipped on a retry after a later failure —
      // the member already exists and re-creating them would trip the per-org
      // phone uniqueness constraint anyway.
      let createdId = memberId;
      if (!createdId) {
        const [firstName, ...rest] = trimmedName.split(/\s+/);
        const lastName = rest.join(" ");
        const fd = new FormData();
        fd.set("firstName", firstName);
        fd.set("lastName", lastName);
        fd.set("phone", phone);
        fd.set("email", email);
        fd.set("branchId", branchId);
        if (gender) fd.set("gender", gender);
        // A membership sale follows, and that call announces the whole
        // enrolment once; without this the member, the sale and the payment
        // each add their own notification and badge count.
        if (hasMembership) fd.set("deferNotification", "1");
        const result = await createMember({ error: null }, fd);
        if (result.error || !result.memberId) {
          setError(result.error ?? "Couldn't add this member.");
          return;
        }
        createdId = result.memberId;
        setMemberId(createdId);
        setDoneName(trimmedName);

        // Uploaded only now that a real member id exists (replaceMemberAvatar
        // needs one, for both the storage path and the ownership check). The
        // member was created successfully above, so a failed photo upload is
        // surfaced without discarding that — a photo can still be added from
        // Edit member.
        if (avatarFile) {
          const avatarFormData = new FormData();
          avatarFormData.set("file", avatarFile);
          const avatarResult = await replaceMemberAvatar(createdId, avatarFormData);
          if (avatarResult.error) setError(avatarResult.error);
          else setAvatarSaved(true);
        }
        // Same deferred-upload reasoning as the avatar above — the ID card
        // is optional and its own server action needs a real member id.
        if (idCardFile) {
          const idCardFormData = new FormData();
          idCardFormData.set("file", idCardFile);
          const idCardResult = await replaceMemberIdCard(createdId, idCardFormData);
          if (idCardResult.error) setError(idCardResult.error);
        }
      }

      if (!hasMembership) {
        if (smartAccessActive && variant === "page") {
          // Without an active membership the door correctly gives this member
          // an expired window. Wait for a membership before sending scan commands.
          try {
            const result = await getMemberEnrollmentPanelAction(createdId);
            setEnrollPanel(result.panel ?? null);
          } catch {
            setEnrollPanel(null);
          }
          if (enrollFace || enrollFingerprint || enrollCard) {
            setEnrollNote("Add a membership before starting device enrollment, so the terminal receives the right access dates.");
          }
        }
        // No plans exist to sell — the member alone is the whole flow.
        router.refresh();
        setDone({ subscriptionId: null, paid: false });
        onCompleted?.({
          memberId: createdId,
          name: trimmedName,
          phone: phone.trim(),
          paymentRecorded: false,
        });
        return;
      }

      // Steps 2 + 3 of the old wizard, still one combined call.
      const fd = new FormData();
      fd.set("memberId", createdId);
      // Always present, empty for a custom membership: the action's schema
      // accepts "" but rejects a missing (null) planId.
      fd.set("planId", selectedPlan ? selectedPlan.id : "");
      if (isCustom) {
        fd.set("planName", customName.trim());
        fd.set("durationDays", String(customDaysNum));
      }
      fd.set("startDate", startDate);
      fd.set("priceRupees", (planPriceMinor / 100).toFixed(2));
      fd.set("paymentIdempotencyKey", paymentIdempotencyKey);
      if (trainerId) fd.set("trainerId", trainerId);
      fd.set("paymentMethod", method);
      fd.set("amountRupees", totalRupees);
      // Stays set on a retry after a failed sale, so the notification the
      // member creation held back is still written once the sale succeeds.
      fd.set("announceNewMember", "1");
      const result = await sellMembershipWithPayment(emptyWithPaymentState, fd);
      if (result.error) {
        setError(result.error);
        return;
      }
      // The initial device user row carries the membership window. Queue it
      // only after the sale has committed, never while this member has no term.
      if (smartAccessActive && variant === "page") await startDeviceEnrollment(createdId);
      const paid = !!result.paymentRecorded;
      router.refresh();
      setDone({ subscriptionId: result.subscriptionId ?? null, paid });
      onCompleted?.({
        memberId: createdId,
        name: trimmedName,
        phone: phone.trim(),
        paymentRecorded: paid,
      });
    } catch {
      setError(
        memberId
          ? "Couldn't record the membership/payment — check your connection and try again."
          : "Couldn't add this member — check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }

  const errorBanner = error ? (
    <p
      role="alert"
      className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent"
    >
      {error}
    </p>
  ) : null;

  // ---------------------------------------------------------------- success
  if (done && variant === "page") {
    return (
      <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
        <div className="scale-in mx-auto flex w-full max-w-md flex-col items-center gap-3 border-[1.5px] border-line bg-paper px-6 py-10 text-center">
          {/* The member's photo when one was saved, otherwise the yellow tick
              box. A small tick sits on the photo so the success cue is the
              same either way. The photo is round, like every other member
              avatar in the app. */}
          <div className="relative">
            {avatarSaved && avatarPreviewUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={avatarPreviewUrl}
                  alt={`${doneName || "Member"}'s photo`}
                  className="h-[88px] w-[88px] rounded-full border-[1.5px] border-ink object-cover"
                />
                <span className="absolute -bottom-1 -right-1 flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-paper bg-hi text-ink">
                  <ConfirmIcon size={16} strokeWidth={2.6} aria-hidden />
                </span>
              </>
            ) : (
              <span className="flex h-[88px] w-[88px] items-center justify-center bg-hi text-ink">
                <ConfirmIcon size={44} strokeWidth={2.6} aria-hidden />
              </span>
            )}
          </div>
          <span className="font-display text-lg">{doneName || "Member"} is in</span>
          <p className="max-w-[280px] text-[12.5px] leading-relaxed text-mute">
            {done.subscriptionId
              ? done.paid
                ? "Membership sold and payment recorded."
                : "Membership sold — payment still pending."
              : "Member added — sell them a membership any time from their profile."}
          </p>
          <div className="mt-2 flex w-full flex-col gap-2">
            {memberId ? (
              <Button variant="primary" icon={MembersIcon} href={`/dashboard/members/${memberId}${branchSuffix}`}>
                View member
              </Button>
            ) : null}
            <Button variant="secondary" icon={AddMemberIcon} onClick={resetForAnother}>
              Add new member
            </Button>
          </div>
        </div>
        {smartAccessActive && memberId && (enrollPanel || enrollNote) ? (
          <div className="mx-auto flex w-full max-w-md flex-col gap-2.5">
            {enrollNote ? (
              <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {enrollNote}
              </p>
            ) : null}
            {enrollPanel ? (
              <DeviceEnrollmentSection
                memberId={memberId}
                memberName={doneName.split(/\s+/)[0] || "them"}
                initial={enrollPanel}
                canAct={Boolean(done.subscriptionId)}
                timeZone={timeZone}
                autoRequest={enrollWaiting}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  // ---------------------------------------------------------------- sections
  const personal = (
    <Section title="Personal information" hint="Who is joining. A photo is optional.">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar url={avatarPreviewUrl} name={fullName || "?"} size={52} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Button variant="text" size="sm" icon={CameraIcon} onClick={() => setAvatarCameraOpen(true)}>
            Take photo
          </Button>
          <Button variant="text" size="sm" icon={UploadImageIcon} onClick={() => avatarInputRef.current?.click()}>
            {avatarPreviewUrl ? "Change photo" : "Upload photo"}
          </Button>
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
        <FieldLabel required>Full name</FieldLabel>
        <input
          ref={nameRef}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="e.g. Meera Joshi"
          required
          aria-invalid={invalidField === "fullName"}
          className={fieldClass(invalidField === "fullName")}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <FieldLabel optional="optional">Gender</FieldLabel>
        <div role="radiogroup" aria-label="Gender" className="flex gap-1.5">
          {(["male", "female"] as const).map((g) => (
            <button
              key={g}
              type="button"
              role="radio"
              aria-checked={gender === g}
              onClick={() => setGender(gender === g ? null : g)}
              className={`flex min-h-[40px] flex-1 items-center justify-center border-[1.5px] px-3 text-center text-[11.5px] font-bold capitalize ${
                gender === g ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink"
              }`}
            >
              <ButtonLabel icon={g === "male" ? MaleIcon : FemaleIcon}>{g}</ButtonLabel>
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel optional="optional">ID card</FieldLabel>
        <button
          type="button"
          onClick={() => idCardInputRef.current?.click()}
          className="flex min-h-[64px] w-full items-center gap-3 border-[1.5px] border-dashed border-line px-3.5 py-3 text-left transition-colors hover:border-ink"
        >
          <CardIcon size={20} className="flex-shrink-0 text-mute3" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[12px] font-bold text-ink">
              {idCardName ?? "Upload ID Card (Optional)"}
            </span>
            <span className="text-[10.5px] text-mute">JPG, PNG or PDF · up to {AVATAR_MAX_SIZE_LABEL}</span>
          </span>
          {idCardName ? (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                handleIdCardFile(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  e.preventDefault();
                  handleIdCardFile(null);
                }
              }}
              className="flex-shrink-0 text-[11px] font-bold text-accent"
            >
              Remove
            </span>
          ) : (
            <UploadImageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
          )}
        </button>
        <input
          ref={idCardInputRef}
          type="file"
          accept={ID_CARD_ACCEPT}
          className="hidden"
          onChange={handleIdCardFileChange}
        />
      </div>
    </Section>
  );

  const contact = (
    <Section title="Contact information" hint="The mobile number is how reminders and receipts reach them.">
      <div ref={phoneRef} className="flex flex-col gap-1.5">
        <FieldLabel required>Mobile number</FieldLabel>
        <PhoneInputIN name="phone" value={phone} onChange={setPhone} />
      </div>
      <label className="flex flex-col gap-1.5">
        <FieldLabel optional="optional">Email</FieldLabel>
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="for receipts"
          className={fieldClass(false)}
        />
      </label>
    </Section>
  );

  const membership = (
    <Section
      title="Membership"
      hint={
        hasPlans
          ? "Pick the plan they are joining on and when it starts."
          : "No active plans yet — this member can be added now and sold a membership later."
      }
    >
      {branches.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <FieldLabel>Home branch</FieldLabel>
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

      <div ref={planRef} className="flex flex-col gap-1.5">
        <FieldLabel required={hasPlans}>Choose a plan</FieldLabel>
        {hasPlans ? (
          <SearchableSelect
            aria-label="Choose a plan"
            value={planId}
            onChange={(id) => {
              setPlanId(id);
              if (invalidField === "planId") setInvalidField(null);
              if (invalidField && id !== CUSTOM_PLAN && invalidField.startsWith("custom")) setInvalidField(null);
            }}
            placeholder="Select a plan"
            searchPlaceholder="Search plans or categories…"
            noResultsMessage="No matching plans."
            invalid={invalidField === "planId"}
            requiredMessage="Choose a plan."
            options={[
              { value: CUSTOM_PLAN, label: "Custom membership", hint: "Set its own name, days and price" },
              ...plans.map((p) => ({
                value: p.id,
                label: planChoiceLabel(p.name, p.group_name),
                hint: `${p.duration_days} days`,
                trailingText: formatMinor(p.list_price_minor, p.currency),
              })),
            ]}
          />
        ) : (
          <p className="border-[1.5px] border-line px-3.5 py-4 text-center text-[12px] text-mute">
            No active plans yet — add one from Plans, or come back to sell a membership later.
          </p>
        )}
      </div>

      {hasPlans && isCustom ? (
        // Rendered only for a custom membership, so none of these fields exist in
        // the DOM (or reach the server) for a saved plan.
        <div className="flex flex-col gap-3 border-[1.5px] border-line bg-sand/40 p-3.5">
          <label className="flex flex-col gap-1.5">
            <FieldLabel required>Membership name</FieldLabel>
            <input
              ref={customNameRef}
              value={customName}
              onChange={(e) => {
                setCustomName(e.target.value);
                if (invalidField === "customName") setInvalidField(null);
              }}
              maxLength={MAX.label}
              placeholder="e.g. Summer special"
              aria-invalid={invalidField === "customName"}
              className={fieldClass(invalidField === "customName")}
            />
          </label>
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3">
            <label className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel required>Duration (days)</FieldLabel>
              <input
                ref={customDaysRef}
                value={customDays}
                onChange={(e) => {
                  setCustomDays(e.target.value);
                  if (invalidField === "customDays") setInvalidField(null);
                }}
                inputMode="numeric"
                placeholder="e.g. 45"
                aria-invalid={invalidField === "customDays"}
                className={fieldClass(invalidField === "customDays")}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel required>Price (₹)</FieldLabel>
              <input
                ref={customPriceRef}
                value={customPrice}
                onChange={(e) => {
                  setCustomPrice(e.target.value);
                  if (invalidField === "customPrice") setInvalidField(null);
                }}
                inputMode="decimal"
                placeholder="e.g. 2500"
                aria-invalid={invalidField === "customPrice"}
                className={fieldClass(invalidField === "customPrice")}
              />
            </label>
          </div>
        </div>
      ) : null}

      {hasPlans ? (
        <>
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel>Start date</FieldLabel>
              <DatePicker
                ariaLabel="Start date"
                size="field"
                value={startDate}
                today={todayIsoDate()}
                onChange={(iso) => iso && setStartDate(iso)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel>Membership ends</FieldLabel>
              <div className="flex min-h-[42px] min-w-0 items-center break-words bg-sand px-3 py-2 text-[13px] font-bold">
                {previewEnd ? formatIsoDate(previewEnd) : isCustom ? "Enter the days" : "Pick a plan first"}
              </div>
            </div>
          </div>

          {branchTrainers.length > 0 ? (
            <label className="flex flex-col gap-1.5">
              <FieldLabel optional="optional, for personal coaching">Trainer</FieldLabel>
              <Select value={String(trainerId)}
onChange={(e) => setTrainerId(e)}
aria-label="Assigned trainer"
options={[({ value: String(""), label: "No trainer" }), ...(branchTrainers.map((t) => (
                  ({ value: String(t.id), label: String(t.name) })
                )))]} />
            </label>
          ) : null}

          <Toggle
            checked={joiningFeeOn}
            onChange={setJoiningFeeOn}
            label="Add joining fee"
            hint="One-time, added to the first payment"
          />
          {joiningFeeOn ? (
            <label className="flex flex-col gap-1.5">
              <FieldLabel required>Joining fee (₹)</FieldLabel>
              <input
                ref={joiningFeeRef}
                value={joiningFeeRupees}
                onChange={(e) => {
                  setJoiningFeeRupees(e.target.value);
                  if (invalidField === "joiningFee") setInvalidField(null);
                }}
                placeholder="e.g. 1500"
                inputMode="decimal"
                aria-invalid={invalidField === "joiningFee"}
                className={fieldClass(invalidField === "joiningFee")}
              />
            </label>
          ) : null}
        </>
      ) : null}
    </Section>
  );

  const payment = hasPlans ? (
    <Section title="Payment" hint="What is being collected today. Choose how the member is paying.">
      <div className="flex flex-col gap-2.5 bg-ink p-4 text-paper">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-hi">Amount due</span>
        <span className="font-display text-[28px] tracking-[-0.02em]">
          {formatMinor(totalMinor, currency)}
        </span>
        <div className="flex flex-col gap-1 border-t border-inkline pt-2.5 text-[12px]">
          {hasMembership && !(isCustom && planPriceMinor <= 0) ? (
            <div className="flex items-center justify-between gap-3 text-mute3">
              <span className="min-w-0 break-words">{membershipLabel}</span>
              <span className="shrink-0">{formatMinor(planPriceMinor, currency)}</span>
            </div>
          ) : isCustom ? (
            <span className="text-mute3">Enter the price to see what is due.</span>
          ) : (
            // Not "Plan plan · ₹0.00" — a breakdown line for a plan nobody
            // has picked yet is a number the form invented.
            <span className="text-mute3">Choose a plan to see what is due.</span>
          )}
          {joiningFeeOn && joiningFeeMinor > 0 ? (
            <div className="flex items-center justify-between text-mute3">
              <span>Joining fee</span>
              <span>{formatMinor(joiningFeeMinor, currency)}</span>
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Payment mode</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {METHODS.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setMethod(m.value)}
              aria-pressed={method === m.value}
              className={`min-h-[40px] flex-1 border-[1.5px] px-3.5 text-[11.5px] font-bold ${
                method === m.value ? "border-ink bg-ink text-paper" : "border-line"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </Section>
  ) : null;

  const deviceEnrollment =
    smartAccessActive && variant === "page" ? (
      <section className="flex flex-col gap-5 border-[1.5px] border-line bg-paper px-5 py-6 sm:px-6" aria-labelledby="add-member-device-enrollment">
        <div className="flex flex-col gap-1.5">
          <h2 id="add-member-device-enrollment" className="font-display text-[18px] tracking-[-0.02em] text-ink">Device enrollment</h2>
          <p className="max-w-[44ch] text-[12.5px] leading-relaxed text-mute">Choose what to capture. It starts on the device once the member is saved.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <EnrollmentButtons
            items={[
              { key: "face", label: enrollFace ? "Face enrollment: on" : "Enroll face", toggle: true, selected: enrollFace, onClick: () => setEnrollFace((v) => !v) },
              { key: "fingerprint", label: enrollFingerprint ? "Fingerprint enrollment: on" : "Enroll fingerprint", toggle: true, selected: enrollFingerprint, onClick: () => setEnrollFingerprint((v) => !v) },
              { key: "card", label: enrollCard ? "RFID card enrollment: on" : "Enroll RFID card", toggle: true, selected: enrollCard, onClick: () => setEnrollCard((v) => !v) },
            ]}
          />
          <p className="min-w-0 text-[12px] font-medium leading-snug text-mute" aria-live="polite">
            {([enrollFace && "Face", enrollFingerprint && "fingerprint", enrollCard && "RFID card"].filter(Boolean) as string[]).join(", ") || "Nothing selected"}{enrollFace || enrollFingerprint || enrollCard ? " will start on the device" : ""}
          </p>
        </div>
        <p className="border-t border-line pt-4 text-[11.5px] leading-relaxed text-mute">
          Nothing is sent until you press Add member. You can redo enrollment or link an existing device ID from the member&rsquo;s profile.
        </p>
      </section>
    ) : null;

  const summaryRows = [
    { k: "Name", v: fullName.trim() || "—" },
    { k: "Mobile", v: phone.trim() ? `+91 ${phone.trim()}` : "—" },
    { k: "Branch", v: branches.find((b) => b.id === branchId)?.name ?? "—" },
    {
      k: "Plan",
      v:
        hasMembership && !(isCustom && planPriceMinor <= 0)
          ? `${membershipLabel} · ${formatMinor(planPriceMinor, currency)}`
          : isCustom
            ? (membershipLabel ?? "—")
            : "—",
    },
    {
      k: "Period",
      v: previewEnd ? `${formatIsoDate(startDate)} – ${formatIsoDate(previewEnd)}` : "—",
    },
    ...(trainerId
      ? [{ k: "Trainer", v: branchTrainers.find((t) => t.id === trainerId)?.name ?? "—" }]
      : []),
  ];

  const summary = (
    <div className="flex flex-col gap-2 border-[1.5px] border-line bg-paper p-4">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Summary</span>
      {summaryRows.map((r) => (
        <div
          key={r.k}
          className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0 last:pb-0"
        >
          <span className="text-[10.5px] text-mute">{r.k}</span>
          <span className="text-right text-[12px] font-bold">{r.v}</span>
        </div>
      ))}
    </div>
  );

  const submitLabel =
    !hasPlans || !hasMembership
      ? "Add member"
      : `Add member · collect ${formatMinor(totalMinor, currency)}`;

  const submitButton = (
    <Button
      type="submit"
      variant="primary"
      fullWidth
      icon={!hasMembership ? AddMemberIcon : CardIcon}
      pending={pending}
      pendingLabel="Saving…"
    >
      {submitLabel}
    </Button>
  );

  const form = (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
    >
      {variant === "sheet" ? (
        <div className="flex flex-col gap-3.5">
          {personal}
          {contact}
          {membership}
          {payment}
          {summary}
          {errorBanner}
          <div className="flex gap-2">
            <Button variant="secondary" icon={CancelIcon} onClick={() => onCancel?.(currentResult(false))} className="flex-1">
              Cancel
            </Button>
            <div className="flex-[2]">{submitButton}</div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
          <div className="flex flex-col gap-4">
            {personal}
            {contact}
            {membership}
            {deviceEnrollment}
          </div>
          <div className="flex flex-col gap-4 lg:sticky lg:top-5">
            {payment}
            {summary}
            {errorBanner}
            <div className="flex flex-col gap-2">
              {submitButton}
              <Link
                href={`/dashboard/members${branchSuffix}`}
                className="flex items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
              >
                <CancelIcon size={ICON_SIZE.button} aria-hidden />
                Cancel
              </Link>
            </div>
          </div>
        </div>
      )}
    </form>
  );

  return form;
}
