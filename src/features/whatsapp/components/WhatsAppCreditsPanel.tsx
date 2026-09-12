"use client";

import { useState } from "react";
import { addWhatsAppCredits } from "@/features/whatsapp/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon, CardIcon } from "@/core/ui/icons";
import type { WhatsAppCreditSummary } from "@/features/whatsapp/credits";

/**
 * Spec section 9/11 — balance, purchased, used, and a manual top-up. See
 * addWhatsAppCredits' own doc comment for why "add credits" isn't a real
 * checkout yet.
 */
export function WhatsAppCreditsPanel({ summary }: { summary: WhatsAppCreditSummary }) {
  const [amount, setAmount] = useState("100");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [balance, setBalance] = useState(summary.balance);

  async function handleAdd() {
    const parsed = Number(amount);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setMessage({ kind: "error", text: "Enter a whole number of credits." });
      return;
    }
    setPending(true);
    setMessage(null);
    const result = await addWhatsAppCredits(parsed);
    setPending(false);
    if (result.error) {
      setMessage({ kind: "error", text: result.error });
      return;
    }
    if (typeof result.balance === "number") setBalance(result.balance);
    setMessage({ kind: "ok", text: `Added ${parsed} credits.` });
  }

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">WhatsApp credits</span>

      <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 text-[12.5px]">
        <Field label="Balance" value={String(balance)} />
        <Field label="Purchased" value={String(summary.purchasedTotal)} />
        <Field label="Used" value={String(summary.usedTotal)} />
      </div>

      <p className="text-[11px] leading-relaxed text-mute">
        Every WhatsApp message costs credits — a utility message (renewal/expiry/payment notices)
        costs 1, a marketing message costs more. Sending stops with a clear error once the balance
        runs out.
      </p>

      <div className="flex items-center gap-2">
        <input
          type="number"
          min={1}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-28 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={pending}
          className="flex flex-1 items-center justify-center press-scale border-[1.5px] border-ink bg-transparent py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={pending ? CardIcon : AddIcon} pending={pending}>
            {pending ? "Adding…" : "Add credits"}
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

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className="text-[15px] font-bold">{value}</span>
    </div>
  );
}
