"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { SectionHeading } from "@/components/SectionHeading";
import { AddIcon, SearchIcon, NextPageIcon, RefreshIcon, AddMemberIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RecordPaymentForm } from "./RecordPaymentForm";
import { AddMemberForm } from "@/features/members/components/AddMemberForm";
import {
  searchMembersForPayment,
  getMemberPaymentContextForPayment,
  getAddMemberOptions,
  listRecentlyJoinedMembersForPayment,
  type MemberSearchResult,
  type RecentMemberResult,
  type AddMemberOptions,
} from "@/features/payments/global-payment-actions";
import type { MemberPaymentContext } from "@/features/payments/payment-context";

/** `joined_on` is a date-only column — pin `timeZone: "UTC"` so formatting
 * can't shift the day depending on the browser's own local offset, same
 * convention the member detail page's own `formatIsoDate` follows. */
function formatJoinedOn(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** A search query that is really a phone number — digits, possibly with the
 * spacing/punctuation people actually type. Reduced to the bare local
 * digits PhoneInputIN expects (it owns the +91 itself). */
function asLocalPhoneDigits(query: string): string {
  const digits = query.replace(/\D/g, "");
  if (digits.length < 6) return "";
  return digits.slice(-10);
}

/**
 * Global "Add payment" entry point — search a member by name or phone, pick
 * them, then record a payment against them directly, without first
 * navigating into their profile. Reuses RecordPaymentForm as-is (the same
 * form the member-detail page uses) once a member is selected, so the
 * submit/validation logic isn't duplicated.
 *
 * Searching for someone who isn't a member yet used to dead-end on the flat
 * text "No members match." — the one moment where the person at the desk is
 * standing in front of a new customer holding money. It now offers to add
 * them, in the real Add-member wizard (embedded, not forked), seeded with
 * whatever was typed. A payment is never recorded against a member who
 * doesn't exist.
 *
 * `role` is required, not optional, on purpose (trainer-roles audit #3): a
 * trainer has zero payment access (payments_select RLS, migration 0025), and
 * this used to be the caller's job to remember — the desktop Overview button
 * checked `role !== "trainer"` before rendering this component at all, but
 * the mobile bottom-tab-bar and the Payments-page trigger both forgot to.
 * Gating here instead means every current and future call site gets it for
 * free; there is no "just render it" path left to fall into.
 */
export function AddPaymentGlobalSheet({
  canRecord,
  label = "Add payment",
  className = "flex-shrink-0 border-none bg-ink px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-hi",
  stacked = false,
}: {
  /** Server-resolved capability. Renders nothing when the owner has not
   * granted this staff member permission. */
  canRecord: boolean;
  label?: string;
  className?: string;
  /** Renders the trigger as icon-over-label instead of icon-beside-label —
   * for the bottom tab bar (P4.3's "New Payment" tab), which needs to look
   * like every other tab in that row rather than like a pill button. Same
   * component, same search/select/record flow underneath either way. */
  stacked?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<MemberSearchResult | null>(null);
  const [context, setContext] = useState<MemberPaymentContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [addMemberOptions, setAddMemberOptions] = useState<AddMemberOptions | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [loadingWizard, setLoadingWizard] = useState(false);
  const [recentMembers, setRecentMembers] = useState<RecentMemberResult[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Loaded once per open, right away — a name/phone to search for isn't
  // always at hand, but "who just walked in" almost always is, so this list
  // is what fills the sheet before anyone types a single character.
  useEffect(() => {
    if (!open || selected) return;
    void listRecentlyJoinedMembersForPayment()
      .then(setRecentMembers)
      .catch(() => setRecentMembers([]))
      .finally(() => setLoadingRecent(false));
  }, [open, selected]);

  function openSheet() {
    setLoadingRecent(true);
    setOpen(true);
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = setTimeout(() => {
      void searchMembersForPayment(value).then((r) => {
        setResults(r);
        setSearching(false);
      });
    }, 300);
  }

  function close() {
    setOpen(false);
    setQuery("");
    setResults([]);
    setSelected(null);
    setContext(null);
    setContextError(null);
    setWizardOpen(false);
  }

  async function pickMember(member: MemberSearchResult) {
    setSelected(member);
    setContext(null);
    setContextError(null);
    setLoadingContext(true);
    const loaded = await getMemberPaymentContextForPayment(member.id);
    setContext(loaded);
    setContextError(loaded ? null : "Couldn't load this member's memberships. Try again.");
    setLoadingContext(false);
  }

  async function startAddMember() {
    setLoadingWizard(true);
    // Loaded once per sheet — plans and branches don't change between two
    // taps of the same button.
    const options = addMemberOptions ?? (await getAddMemberOptions());
    setLoadingWizard(false);
    if (!options) {
      setContextError("Couldn't open the new-member form. Try the Members screen.");
      return;
    }
    setAddMemberOptions(options);
    setWizardOpen(true);
  }

  const trimmedQuery = query.trim();
  const prefillPhone = asLocalPhoneDigits(trimmedQuery);
  const prefillName = prefillPhone ? "" : trimmedQuery;

  // After every hook, so the Rules of Hooks hold regardless of role — a
  // trainer simply gets no trigger button at all, on every surface this
  // component is used from.
  if (!canRecord) return null;

  return (
    <>
      {stacked ? (
        <button
          type="button"
          onClick={openSheet}
          className={`press-scale flex flex-col items-center justify-center gap-1.5 px-0.5 ${className}`}
        >
          <AddIcon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
          <span className="text-[11px] font-bold leading-none">{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={openSheet}
          className={`press-scale flex items-center justify-center gap-2 ${className}`}
        >
          <AddIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
          {label}
        </button>
      )}

      {/* The real Add-member form, embedded in its own sheet rather than
          forked into a second copy of itself — the same component the
          dedicated /dashboard/members/new page renders, in its `sheet`
          variant. Navigating away to that page would abandon the payment
          this sheet exists to take. */}
      {addMemberOptions ? (
        <Sheet
          open={wizardOpen}
          onClose={() => setWizardOpen(false)}
          eyebrow="Payment"
          title="New member"
        >
          <AddMemberForm
            // Keyed on the prefill so searching again after backing out
            // reopens the form seeded with the NEW query — a mounted form
            // would otherwise keep the first one's initial state.
            key={`${prefillName}|${prefillPhone}`}
            variant="sheet"
            plans={addMemberOptions.plans}
            branches={addMemberOptions.branches}
            defaultBranchId={addMemberOptions.defaultBranchId}
            trainers={addMemberOptions.trainers}
            prefillName={prefillName}
            prefillPhone={prefillPhone}
            onCompleted={({ memberId, name, phone, paymentRecorded }) => {
              setWizardOpen(false);
              router.refresh();
              if (paymentRecorded) {
                // The form already collected the money — there is nothing
                // left for this sheet to do.
                close();
                return;
              }
              // "Pay later": drop back here with the new member selected, so
              // the payment can be taken without searching for them again.
              // memberCode isn't known here (createMember's own return
              // doesn't carry it) and isn't shown anywhere past this point —
              // pickMember only needs it to satisfy MemberSearchResult's
              // shape, not to display it.
              void pickMember({ id: memberId, memberCode: "", name, phone: phone || null });
            }}
            onCancel={(created) => {
              setWizardOpen(false);
              if (!created) return;
              // A member created a moment ago exists whether or not the rest
              // of the form was finished — carry them back rather than
              // making the user search for someone they just added.
              router.refresh();
              void pickMember({
                id: created.memberId,
                memberCode: "",
                name: created.name,
                phone: created.phone || null,
              });
            }}
          />
        </Sheet>
      ) : null}

      <Sheet
        open={open && !wizardOpen}
        onClose={close}
        eyebrow="Payment"
        title={selected ? selected.name : "Add payment"}
        maxHeightClassName="max-h-[92%]"
      >
        {!selected ? (
          <div className="flex min-h-[62vh] flex-col gap-3">
            <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3">
              <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
              <input
                autoFocus
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder="Search name, phone or member ID"
                className="min-h-[44px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
              />
            </label>

            {searching ? (
              <p className="py-6 text-center text-[12px] text-mute">Searching…</p>
            ) : results.length > 0 ? (
              <div className="flex flex-col">
                {results.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void pickMember(m)}
                    className="flex items-center gap-2.5 border-b border-line py-2.5 text-left transition-colors last:border-b-0 hover:bg-sand/40"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] font-bold">{m.name}</span>
                      <span className="text-[10.5px] text-mute">{m.phone ?? "no phone"}</span>
                    </span>
                    <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                  </button>
                ))}
              </div>
            ) : trimmedQuery ? (
              <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-4 py-6 text-center">
                <span className="text-[13px] font-bold">No member found</span>
                <p className="text-[11.5px] leading-relaxed text-mute">
                  Nobody on this branch matches &ldquo;{trimmedQuery}&rdquo;. Add them, then take
                  the payment.
                </p>
                <button
                  type="button"
                  onClick={() => void startAddMember()}
                  disabled={loadingWizard}
                  className="flex items-center justify-center gap-2 border-none bg-ink px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-hi disabled:pointer-events-none disabled:opacity-60"
                >
                  <ButtonLabel icon={AddMemberIcon} pending={loadingWizard}>
                    {loadingWizard ? "Opening…" : "Add new member"}
                  </ButtonLabel>
                </button>
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-2.5">
                <SectionHeading label="Recently joined" />
                {loadingRecent ? (
                  <p className="py-6 text-center text-[12px] text-mute">Loading…</p>
                ) : recentMembers.length > 0 ? (
                  <div className="flex flex-col">
                    {recentMembers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void pickMember(m)}
                        className="flex items-center gap-2.5 border-b border-line py-2.5 text-left transition-colors last:border-b-0 hover:bg-sand/40"
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-[13px] font-bold">{m.name}</span>
                          <span className="text-[10.5px] text-mute">{m.phone ?? "no phone"}</span>
                        </span>
                        <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-mute3">
                          Joined {formatJoinedOn(m.joinedOn)}
                        </span>
                        <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-6 text-center text-[12px] text-mute">
                    No members on this branch yet — search above or add one.
                  </p>
                )}
              </div>
            )}

            {contextError ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {contextError}
              </p>
            ) : null}
          </div>
        ) : loadingContext ? (
          <p className="py-6 text-center text-[12px] text-mute">Loading…</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2.5 border-[1.5px] border-line px-3 py-2.5">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{selected.name}</span>
                <span className="text-[10.5px] text-mute">{selected.phone ?? "no phone"}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setContext(null);
                  setContextError(null);
                }}
                className="flex flex-shrink-0 items-center gap-2 text-[11px] font-bold text-accent"
              >
                <RefreshIcon size={ICON_SIZE.button} aria-hidden />
                Change
              </button>
            </div>
            {context ? (
              <RecordPaymentForm
                context={context}
                onSuccess={() => {
                  router.refresh();
                  close();
                }}
              />
            ) : (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {contextError ?? "Couldn't load this member."}
              </p>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
}
