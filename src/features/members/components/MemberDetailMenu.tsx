"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFormStatus } from "react-dom";
import { freezeSubscription, unfreezeSubscription } from "@/features/subscriptions/actions";
import { MoreIcon, EditIcon, CardIcon, ArchiveIcon, RestoreIcon, RemoveMemberIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { IdCardViewer } from "@/components/IdCardViewer";
import { EditMemberSheet, type EditMemberEnrollment } from "./EditMemberSheet";
import { DeleteMemberSheet } from "./DeleteMemberSheet";
import type { WhatsAppPermissionStatus } from "@/features/whatsapp/permission-status";

const ITEM_CLASS =
  "flex min-h-[38px] w-full items-center gap-2.5 px-3 text-left text-[12.5px] font-semibold text-ink transition-colors hover:bg-sand disabled:pointer-events-none disabled:opacity-50";

type DialogKind = "edit" | "delete" | null;

/**
 * The member detail page's own "⋯" menu, near the name/status area — the
 * same portalled-dropdown pattern `MemberRowMenu` already uses on the
 * Members list, reused here rather than reinvented, for the actions that
 * used to be buried in a footer section far down the page: Edit member,
 * View ID card, Freeze/Unfreeze membership, and Delete member (kept visually
 * separated as the last, accent-colored item, behind a divider).
 *
 * Edit/Delete/View-ID are each the *same* Sheet/lightbox the rest of the app
 * already uses (EditMemberSheet, DeleteMemberSheet, IdCardViewer) — this
 * menu only supplies the trigger and drives their visibility via their
 * `open`/`onOpenChange` controlled props, so there is exactly one
 * implementation of each flow, not a second copy living in a menu.
 */
export function MemberDetailMenu({
  memberId,
  memberName,
  firstName,
  lastName,
  phone,
  email,
  gender,
  whatsappOptOut,
  whatsappPermissionStatus,
  avatarUrl,
  idCardUrl,
  idCardDisplayUrl,
  idCardIsPdf,
  enrollment = null,
  branchId,
  outstandingMinor,
  currency,
  canManageMember,
  currentSubscriptionId,
  currentSubscriptionStatus,
  isExpired,
  defaultOpenEdit = false,
}: {
  memberId: string;
  memberName: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  gender?: "male" | "female" | null;
  whatsappOptOut?: boolean;
  whatsappPermissionStatus?: WhatsAppPermissionStatus;
  avatarUrl: string | null;
  idCardUrl?: string | null;
  /** The resolved, signed/public display URL for the lightbox — null when
   * the member has no ID card on file, in which case "View ID card" isn't
   * offered at all. */
  idCardDisplayUrl: string | null;
  idCardIsPdf: boolean;
  /** Smart Access active → the edit sheet shows the eSSL enrollment ID. */
  enrollment?: EditMemberEnrollment | null;
  branchId: string;
  outstandingMinor: number;
  currency: string;
  /** Mirrors the page's own `canManageMember` (role !== "trainer") — a
   * trainer can still open "View ID card" (read-only) but never Edit,
   * Freeze or Delete. */
  canManageMember: boolean;
  currentSubscriptionId: string | null;
  currentSubscriptionStatus: string | null;
  /** Whether the member's current term has already lapsed (derived
   * "Expired" status) — a term this stale can't be frozen, so the item is
   * shown disabled with a tooltip instead of hidden outright. */
  isExpired: boolean;
  /** Opens straight to the Edit sheet — the Members list's row menu links
   * here with `?edit=1`, same as before this menu existed. */
  defaultOpenEdit?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogKind>(defaultOpenEdit ? "edit" : null);
  const [idOpen, setIdOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_WIDTH = 216;

  function place() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const below = spaceBelow >= 220;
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

  const canFreeze = canManageMember && Boolean(currentSubscriptionId);
  const frozen = currentSubscriptionStatus === "frozen";
  const freezeDisabled = canFreeze && !frozen && isExpired;

  const hasAnyItem = canManageMember || Boolean(idCardDisplayUrl);
  if (!hasAnyItem) return null;

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${memberName}`}
        onClick={() => setOpen((o) => !o)}
        className="press-scale flex h-8 w-8 flex-shrink-0 items-center justify-center text-paper/75 transition-colors hover:text-paper"
      >
        <MoreIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`More actions for ${memberName}`}
              style={{
                position: "fixed",
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="fade-in z-[55] flex flex-col overflow-hidden border-[1.5px] border-ink bg-paper py-1 shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              {canManageMember ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDialog("edit");
                    setOpen(false);
                  }}
                  className={ITEM_CLASS}
                >
                  <EditIcon size={ICON_SIZE.button} aria-hidden />
                  Edit member
                </button>
              ) : null}

              {idCardDisplayUrl ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIdOpen(true);
                    setOpen(false);
                  }}
                  className={ITEM_CLASS}
                >
                  <CardIcon size={ICON_SIZE.button} aria-hidden />
                  View ID card
                </button>
              ) : null}

              {canFreeze ? (
                frozen ? (
                  <form action={unfreezeSubscription} role="none">
                    <input type="hidden" name="subscriptionId" value={currentSubscriptionId ?? ""} />
                    <FreezeMenuItem frozen />
                  </form>
                ) : freezeDisabled ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled
                    title="Only active memberships can be frozen."
                    className={ITEM_CLASS}
                  >
                    <ArchiveIcon size={ICON_SIZE.button} aria-hidden />
                    Freeze membership
                  </button>
                ) : (
                  <form action={freezeSubscription} role="none">
                    <input type="hidden" name="subscriptionId" value={currentSubscriptionId ?? ""} />
                    <FreezeMenuItem frozen={false} />
                  </form>
                )
              ) : null}

              {canManageMember ? (
                <>
                  <span className="my-1 h-px bg-line" aria-hidden />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDialog("delete");
                      setOpen(false);
                    }}
                    className={`${ITEM_CLASS} text-accent`}
                  >
                    <RemoveMemberIcon size={ICON_SIZE.button} aria-hidden />
                    Archive member
                  </button>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      {canManageMember ? (
        <EditMemberSheet
          memberId={memberId}
          firstName={firstName}
          lastName={lastName}
          phone={phone}
          email={email}
          gender={gender}
          whatsappOptOut={whatsappOptOut}
          whatsappPermissionStatus={whatsappPermissionStatus}
          avatarUrl={avatarUrl}
          idCardUrl={idCardUrl}
          enrollment={enrollment}
          hideTrigger
          open={dialog === "edit"}
          onOpenChange={(v) => setDialog(v ? "edit" : null)}
        />
      ) : null}

      {canManageMember ? (
        <DeleteMemberSheet
          memberId={memberId}
          memberName={memberName}
          branchId={branchId}
          outstandingMinor={outstandingMinor}
          currency={currency}
          hideTrigger
          open={dialog === "delete"}
          onOpenChange={(v) => setDialog(v ? "delete" : null)}
        />
      ) : null}

      {idCardDisplayUrl ? (
        <IdCardViewer url={idCardDisplayUrl} isPdf={idCardIsPdf} open={idOpen} onOpenChange={setIdOpen} />
      ) : null}
    </div>
  );
}

/** Left-aligned to match the other menu rows — see `MemberRowMenu`'s own
 * identical `FreezeMenuItem`, which this mirrors, for why `useFormStatus`
 * is read directly here instead of `SubmitButton`. */
function FreezeMenuItem({ frozen }: { frozen: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={ITEM_CLASS}>
      {frozen ? <RestoreIcon size={ICON_SIZE.button} aria-hidden /> : <ArchiveIcon size={ICON_SIZE.button} aria-hidden />}
      {pending ? (frozen ? "Unfreezing…" : "Freezing…") : frozen ? "Unfreeze membership" : "Freeze membership"}
    </button>
  );
}
