"use client";
import { Select } from "@/components/Select";
import { Button } from "@/components/Button";
import { CallIcon, EmailIcon, RefreshIcon, SendIcon, SignInIcon } from "@/core/ui/icons";


import { useEffect, useRef, useState } from "react";
import { OtpCodeInput, type OtpCodeInputHandle } from "@/components/OtpCodeInput";
import { useRouter } from "next/navigation";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { safeDashboardReturnTo } from "@/core/auth/return-to";

const FIELD =
  "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink placeholder:text-mute3 focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";

export function WhatsAppLoginPanel({ onUseEmail, returnTo }: { onUseEmail: () => void; returnTo?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [localPhone, setLocalPhone] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const otpRef = useRef<OtpCodeInputHandle>(null);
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
      setCode("");
      setCooldown(30);
      requestAnimationFrame(() => otpRef.current?.focus());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't send a code right now.");
    } finally {
      setPending(false);
    }
  }

  async function verifyCode(otp = code) {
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
      setCode("");
      requestAnimationFrame(() => otpRef.current?.focus());
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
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
          <Button
            variant="primary"
            fullWidth
            icon={SendIcon}
            onClick={sendCode}
            disabled={localPhone.replace(/\D/g, "").length !== 10}
            pending={pending}
            pendingLabel="Sending…"
          >
            Send OTP
          </Button>
        </>
      ) : (
        <>
          <OtpCodeInput ref={otpRef} value={code} onChange={setCode} disabled={pending} />
          <Button
            variant="primary"
            fullWidth
            icon={SignInIcon}
            onClick={() => verifyCode()}
            disabled={code.length !== 6}
            pending={pending}
            pendingLabel="Verifying…"
          >
            Verify &amp; Sign In
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="text" size="sm" icon={CallIcon} onClick={() => { setStep("phone"); setError(null); }}>
              Use another number
            </Button>
            <Button variant="text" size="sm" icon={RefreshIcon} onClick={sendCode} disabled={pending || cooldown > 0}>
              {cooldown > 0 ? `Resend code in 00:${String(cooldown).padStart(2, "0")}` : "Resend code"}
            </Button>
          </div>
        </>
      )}

      {error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p> : null}
      <Button variant="text" size="sm" icon={EmailIcon} onClick={onUseEmail} className="self-center">
        Use email or username instead
      </Button>
    </div>
  );
}
