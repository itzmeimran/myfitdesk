"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { sendTestEmail } from "@/features/email/actions";
import { EmailIcon } from "@/core/ui/icons";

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
      <Button
        variant="secondary"
        fullWidth
        icon={EmailIcon}
        onClick={handleClick}
        pending={pending}
        pendingLabel="Sending…"
        className="sm:w-auto sm:self-start"
      >
        Send test email
      </Button>
      {message ? (
        <p className={`text-[11.5px] font-semibold ${message.kind === "error" ? "text-accent" : "text-mute"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
