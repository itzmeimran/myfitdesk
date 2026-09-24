"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, useFormStatus } from "react-dom";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { archivePlan, unarchivePlan } from "@/features/plans/actions";
import { MoreIcon, ArchiveIcon, UnarchiveIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const ITEM_CLASS =
  "flex min-h-[38px] w-full items-center gap-2.5 px-3 text-left text-[12.5px] font-semibold text-ink transition-colors hover:bg-sand disabled:pointer-events-none disabled:opacity-50";

/**
 * A plan card's "⋯" menu — Archive/Unarchive, moved out of always-visible
 * buttons beside "Edit" to cut card clutter. Same portalled-dropdown
 * pattern as `GroupActionsMenu`/`MemberRowMenu`.
 *
 * Archiving is the one destructive-*feeling* action here (it stops the plan
 * from being offered to new members, even though nothing is deleted — see
 * `archivePlan`'s own doc comment), so it opens a confirmation sheet instead
 * of submitting straight away. Unarchiving has no such consequence — it
 * just re-offers the plan — so it stays a direct one-click submit, matching
 * every other reversible archive toggle in this app.
 */
export function PlanActionsMenu({ planId, planName, archived }: { planId: string; planName: string; archived: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_WIDTH = 176;

  function place() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const below = spaceBelow >= 100;
    setPosition({
      left: Math.min(Math.max(margin, rect.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - margin),
      ...(below ? { top: rect.bottom + gap } : { bottom: window.innerHeight - rect.top + gap }),
    });
  }

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${planName}`}
        onClick={() => setOpen((o) => !o)}
        className="press-scale flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-line text-mute transition-colors hover:border-ink hover:text-ink"
      >
        <MoreIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`More actions for ${planName}`}
              style={{
                position: "fixed",
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="fade-in z-[55] flex flex-col overflow-hidden border-[1.5px] border-ink bg-paper py-1 shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              {archived ? (
                <form action={unarchivePlan} role="none" onSubmit={() => setOpen(false)}>
                  <input type="hidden" name="planId" value={planId} />
                  <UnarchiveMenuSubmit />
                </form>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setConfirmOpen(true);
                    setOpen(false);
                  }}
                  className={ITEM_CLASS}
                >
                  <ArchiveIcon size={ICON_SIZE.button} aria-hidden />
                  Archive
                </button>
              )}
            </div>,
            document.body,
          )
        : null}

      {!archived ? (
        <ArchivePlanConfirmSheet
          planId={planId}
          planName={planName}
          open={confirmOpen}
          onClose={() => setConfirmOpen(false)}
        />
      ) : null}
    </div>
  );
}

function UnarchiveMenuSubmit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} role="menuitem" className={ITEM_CLASS}>
      <UnarchiveIcon size={ICON_SIZE.button} aria-hidden />
      {pending ? "Unarchiving…" : "Unarchive"}
    </button>
  );
}

/** `archivePlan` is a plain void server action (`<form action={archivePlan}>`,
 * same shape every other archive toggle in this app already uses) rather
 * than a `useActionState` one, so there's no returned state to key a "did
 * it succeed" close-the-sheet effect off. `ArchiveSubmit` below watches its
 * own `useFormStatus().pending` transition from true -> false instead — the
 * same "wasPending" pattern `EditGroupSheet`/`EditPlanSheet` already use —
 * and closes the sheet once the mutation (and its `revalidatePath`) has
 * settled. A thrown error is instead caught by the nearest error boundary,
 * same as every other void form action here, so there's no error path to
 * handle inline. */
function ArchivePlanConfirmSheet({
  planId,
  planName,
  open,
  onClose,
}: {
  planId: string;
  planName: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} eyebrow={planName} title="Archive this plan?">
      <p className="text-[12.5px] leading-relaxed text-mute">
        Archiving this plan prevents it from being assigned to new members. Existing members using
        this plan will not be affected — their membership and payment history stays exactly as it
        is.
      </p>

      <form action={archivePlan} className="mt-3 flex gap-2">
        <input type="hidden" name="planId" value={planId} />
        <button
          type="button"
          onClick={onClose}
          className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
        >
          <CancelIcon size={ICON_SIZE.button} aria-hidden />
          Cancel
        </button>
        <ArchiveSubmit onDone={onClose} />
      </form>
    </Sheet>
  );
}

function ArchiveSubmit({ onDone }: { onDone: () => void }) {
  const { pending } = useFormStatus();
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) onDone();
    wasPending.current = pending;
  }, [pending, onDone]);

  return (
    <button
      type="submit"
      disabled={pending}
      className="flex flex-1 items-center justify-center border-[1.5px] border-accent bg-transparent py-3 text-[12.5px] font-bold text-accent hover:bg-accent hover:text-paper disabled:pointer-events-none disabled:opacity-60"
    >
      <ButtonLabel icon={ArchiveIcon} pending={pending}>
        {pending ? "Archiving…" : "Archive plan"}
      </ButtonLabel>
    </button>
  );
}
