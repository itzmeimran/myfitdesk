"use client";
import { Button } from "@/components/Button";
import { CallIcon, EmailIcon, RefreshIcon, SendIcon, SignInIcon } from "@/core/ui/icons";


import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatE164ForDisplay, toE164 } from "@/core/phone/normalize";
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
  const phone = toE164(localPhone);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function sendCode() {
    if (pending || !phone) return;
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
    if (pending || !phone || otp.length !== 6) return;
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
            ? "Use the mobile number registered for your gym owner or team access. No password needed."
            : `Enter the 6-digit WhatsApp code for ${formatE164ForDisplay(phone ?? localPhone).replace(/(\d{2})\s\d{4}/, "$1 ••••")}.`}
        </p>
      </div>

      {step === "phone" ? (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Mobile number</span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={localPhone}
                onChange={(event) => setLocalPhone(event.target.value)}
                maxLength={32}
                placeholder="98765 43210 or +91 98765 43210"
                className={FIELD}
                disabled={pending}
              />
            <span className="text-[11px] text-mute">For numbers outside India, include + and the country code.</span>
          </label>
          <Button
            variant="primary"
            fullWidth
            icon={SendIcon}
            onClick={sendCode}
            disabled={!phone || pending}
            pending={pending}
            pendingLabel="Sending…"
          >
            Send OTP
          </Button>
          <Button variant="text" size="sm" icon={SignInIcon} disabled={!phone || pending}
            onClick={() => { setStep("otp"); setError(null); requestAnimationFrame(() => refs.current[0]?.focus()); }}>
            I already have a code
          </Button>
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
          <Button
            variant="primary"
            fullWidth
            icon={SignInIcon}
            onClick={verifyCode}
            disabled={digits.some((digit) => !digit)}
            pending={pending}
            pendingLabel="Verifying…"
          >
            Verify &amp; Sign In
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="text" size="sm" icon={CallIcon} disabled={pending} onClick={() => { setStep("phone"); setError(null); }}>
              Use another number
            </Button>
            <Button variant="text" size="sm" icon={RefreshIcon} onClick={sendCode} disabled={pending || cooldown > 0}>
              {cooldown > 0 ? `Resend code in 00:${String(cooldown).padStart(2, "0")}` : "Resend code"}
            </Button>
          </div>
        </>
      )}

      {error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p> : null}
      <Button variant="text" size="sm" icon={EmailIcon} disabled={pending} onClick={onUseEmail} className="self-center">
        Use email or username instead
      </Button>
    </div>
  );
}
