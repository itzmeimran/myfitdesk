"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { disconnectWhatsAppAccount, testWhatsAppConnection } from "@/features/whatsapp/actions";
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
        <Button
          variant="secondary"
          icon={SendIcon}
          onClick={handleTest}
          disabled={pending !== null && pending !== "test"}
          pending={pending === "test"}
          pendingLabel="Testing…"
          className="flex-1"
        >
          Test connection
        </Button>
        <Button
          variant="danger"
          icon={DisconnectIcon}
          onClick={handleDisconnect}
          disabled={pending !== null && pending !== "disconnect"}
          pending={pending === "disconnect"}
          pendingLabel="Disconnecting…"
          className="flex-1"
        >
          Disconnect WhatsApp
        </Button>
      </div>
      {message ? (
        <p className={`text-[11.5px] font-semibold ${message.kind === "error" ? "text-accent" : "text-mute"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
