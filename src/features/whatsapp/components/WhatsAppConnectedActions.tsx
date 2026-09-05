"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { disconnectWhatsAppAccount, testWhatsAppConnection } from "@/features/whatsapp/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SendIcon, DisconnectIcon } from "@/core/ui/icons";

export function WhatsAppConnectedActions() {
  const router = useRouter();
  const [pending, setPending] = useState<"test" | "disconnect" | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function handleTest() {
    setPending("test");
    setMessage(null);
    const result = await testWhatsAppConnection();
    setPending(null);
    setMessage(
      result.error ? { kind: "error", text: result.error } : { kind: "ok", text: "WhatsApp connection is working." },
    );
    router.refresh();
  }

  async function handleDisconnect() {
    setPending("disconnect");
    setMessage(null);
    const result = await disconnectWhatsAppAccount();
    setPending(null);
    if (result.error) setMessage({ kind: "error", text: result.error });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleTest}
          disabled={pending !== null}
          className="flex min-h-[40px] flex-1 items-center justify-center border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={SendIcon} pending={pending === "test"}>
            {pending === "test" ? "Testing…" : "Test connection"}
          </ButtonLabel>
        </button>
        <button
          type="button"
          onClick={handleDisconnect}
          disabled={pending !== null}
          className="flex min-h-[40px] flex-1 items-center justify-center border-[1.5px] border-accent bg-transparent text-[11.5px] font-bold text-accent hover:bg-accent hover:text-paper disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={DisconnectIcon} pending={pending === "disconnect"}>
            {pending === "disconnect" ? "Disconnecting…" : "Disconnect WhatsApp"}
          </ButtonLabel>
        </button>
      </div>
      {message ? (
        <p className={`text-[11.5px] font-semibold ${message.kind === "error" ? "text-accent" : "text-mute"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
