"use client";
import { Select } from "@/components/Select";


import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { safeDashboardReturnTo } from "@/core/auth/return-to";

const FIELD =
  "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink placeholder:text-mute3 focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";

export function WhatsAppLoginPanel({ onUseEmail, returnTo }: { onUseEmail: () => void; returnTo?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [localPhone, setLocalPhone] = useState("");
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const phone = `+91${localPhone.replace(/\D/g, "")}`;

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function sendCode() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/whatsapp/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Couldn't send a code right now.");
      setStep("otp");
      setDigits(["", "", "", "", "", ""]);
      setCooldown(30);
      requestAnimationFrame(() => refs.current[0]?.focus());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't send a code right now.");
    } finally {
      setPending(false);
    }
  }

  async function verifyCode() {
    const otp = digits.join("");
    if (otp.length !== 6) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/whatsapp/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "That code couldn't be verified.");
      router.replace(safeDashboardReturnTo(returnTo));
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That code couldn't be verified.");
      setDigits(["", "", "", "", "", ""]);
      requestAnimationFrame(() => refs.current[0]?.focus());
    } finally {
      setPending(false);
    }
  }

  function setDigit(index: number, value: string) {
    const clean = value.replace(/\D/g, "").slice(-1);
    setDigits((current) => current.map((digit, i) => (i === index ? clean : digit)));
    if (clean && index < 5) refs.current[index + 1]?.focus();
  }

  function pasteDigits(value: string) {
    const pasted = value.replace(/\D/g, "").slice(0, 6).split("");
    if (!pasted.length) return;
    setDigits(Array.from({ length: 6 }, (_, index) => pasted[index] ?? ""));
    refs.current[Math.min(pasted.length, 6) - 1]?.focus();
  }

  return (
    <div className="flex flex-col gap-4 p-6 sm:p-7">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-xl tracking-[-0.02em]">
          {step === "phone" ? "Continue with WhatsApp" : "Enter verification code"}
        </h2>
        <p className="text-[11.5px] leading-relaxed text-mute">
          {step === "phone"
            ? "Use the mobile number your gym registered for your team access."
            : `If this number has MyFitDesk access, a 6-digit code was sent to ${formatE164ForDisplay(phone).replace(/(\d{2})\s\d{4}/, "$1 ••••")}.`}
        </p>
      </div>

      {step === "phone" ? (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Mobile number</span>
            <div className="grid grid-cols-[88px_1fr] gap-2">
              <Select aria-label="Country code"
defaultValue={String("+91")}
disabled={pending}
options={[({ value: String("+91"), label: "🇮🇳 +91" })]} />
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                value={localPhone}
                onChange={(event) => setLocalPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="98765 43210"
                className={FIELD}
                disabled={pending}
              />
            </div>
          </label>
          <button
            type="button"
            onClick={sendCode}
            disabled={pending || localPhone.replace(/\D/g, "").length !== 10}
            className="flex w-full items-center justify-center bg-ink py-4 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink disabled:pointer-events-none disabled:opacity-60"
          >
            {pending ? "Sending…" : "Send OTP"}
          </button>
        </>
      ) : (
        <>
          <div className="grid grid-cols-6 gap-1.5" onPaste={(event) => { event.preventDefault(); pasteDigits(event.clipboardData.getData("text")); }}>
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(element) => { refs.current[index] = element; }}
                aria-label={`Digit ${index + 1}`}
                inputMode="numeric"
                autoComplete={index === 0 ? "one-time-code" : "off"}
                value={digit}
                onChange={(event) => setDigit(index, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Backspace" && !digits[index] && index > 0) refs.current[index - 1]?.focus();
                }}
                className="aspect-square min-w-0 border-[1.5px] border-ink bg-paper text-center text-lg font-bold focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                disabled={pending}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={verifyCode}
            disabled={pending || digits.some((digit) => !digit)}
            className="flex w-full items-center justify-center bg-ink py-4 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink disabled:pointer-events-none disabled:opacity-60"
          >
            {pending ? "Verifying…" : "Verify & Sign In"}
          </button>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
            <button type="button" onClick={() => { setStep("phone"); setError(null); }} className="underline underline-offset-2">
              Use another number
            </button>
            <button type="button" onClick={sendCode} disabled={pending || cooldown > 0} className="underline underline-offset-2 disabled:no-underline disabled:opacity-55">
              {cooldown > 0 ? `Resend code in 00:${String(cooldown).padStart(2, "0")}` : "Resend code"}
            </button>
          </div>
        </>
      )}

      {error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p> : null}
      <button type="button" onClick={onUseEmail} className="text-center text-[11px] font-semibold text-mute underline underline-offset-2 hover:text-ink">
        Use email or username instead
      </button>
    </div>
  );
}
