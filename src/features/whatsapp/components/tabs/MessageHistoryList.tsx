"use client";

import { useMemo, useState } from "react";
import type { WhatsAppMessageRow } from "@/features/whatsapp/queries";
import { STATUS_LABEL, ORIGIN_LABEL } from "@/features/whatsapp/message-labels";
import { MessageDetailSheet } from "./MessageDetailSheet";
import { SearchIcon, WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EmptyState } from "@/components/EmptyState";
import { whatsappMessageStatusStyle } from "@/core/ui/status-style";

/**
 * The real audit trail (spec section 3) — a row per message, click for full
 * detail. Search is client-side over the page the server already filtered
 * (see MessageHistoryTab/listWhatsAppMessages for the real, DB-level
 * filters) — a member's name doesn't live on this table, so a true DB
 * search would need a join this list doesn't otherwise pay for; searching
 * "on this page" only is the same honest trade-off the Transactions/Bulk
 * campaign lists in this app already make.
 */
export function MessageHistoryList({ messages }: { messages: WhatsAppMessageRow[] }) {
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => (m.memberName ?? "").toLowerCase().includes(q) || m.phoneNumberE164.includes(q));
  }, [messages, query]);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3">
        <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search member name or phone (this page)"
          className="min-h-[42px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
        />
      </label>

      {visible.length === 0 ? (
        <EmptyState
          icon={WhatsAppIcon}
          padding="md"
          className="fade-in"
          title={messages.length === 0 ? "No messages match these filters" : "No messages match your search"}
        />
      ) : (
        <div className="fade-in flex flex-col divide-y-[1.5px] divide-line border-[1.5px] border-line">
          {visible.map((m) => {
            const { badgeClass, rowTintClass, icon: StatusIcon } = whatsappMessageStatusStyle(m.status);
            return (
              <MessageDetailSheet
                key={m.id}
                message={m}
                className={`flex w-full flex-col gap-1.5 px-3.5 py-2.5 text-left transition-colors hover:bg-sand/30 ${rowTintClass}`}
              >
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate font-semibold">{m.memberName ?? m.phoneNumberE164}</span>
                  <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
                    {ORIGIN_LABEL[m.origin]}
                  </span>
                  <span
                    className={`flex flex-shrink-0 items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] ${badgeClass}`}
                  >
                    <StatusIcon size={ICON_SIZE.badge} aria-hidden />
                    {STATUS_LABEL[m.status]}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-mute">
                  <span className="min-w-0 flex-1 truncate">{m.templateName ?? "—"}</span>
                  <span className="flex-shrink-0">
                    {new Date(m.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ·{" "}
                    {m.creditsUsed} credit{m.creditsUsed === 1 ? "" : "s"}
                  </span>
                </div>
                {m.status === "failed" && m.errorMessage ? (
                  <p className="border-[1.5px] border-accent/25 bg-paper px-2.5 py-1.5 text-[11px] font-medium text-accent">
                    {m.errorMessage}
                  </p>
                ) : null}
              </MessageDetailSheet>
            );
          })}
        </div>
      )}
    </div>
  );
}
