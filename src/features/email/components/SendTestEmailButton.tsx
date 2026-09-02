"use client";

import { useState } from "react";
import { sendTestEmail } from "@/features/email/actions";

export function SendTestEmailButton() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function handleClick() {
    setPending(true);
    setMessage(null);
    const result = await sendTestEmail();
    setPending(false);
    setMessage(
      result.error ? { kind: "error", text: result.error } : { kind: "ok", text: "Test email sent — check your inbox." },
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="min-h-[40px] w-full border-[1.5px] border-ink bg-transparent text-[12px] font-bold text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Sending…" : "Send test email"}
      </button>
      {message ? (
        <p className={`text-[11.5px] font-semibold ${message.kind === "error" ? "text-accent" : "text-mute"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
