"use client";

import { useMemo, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import {
  CopyIcon,
  ConfirmIcon,
  TemplateIcon,
  SearchIcon,
  AddIcon,
  CancelIcon,
  WhatsAppIcon,
  MembersIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { searchMembersForPayment, type MemberSearchResult } from "@/features/payments/global-payment-actions";
import { listAllBranchMembersForBroadcast } from "../actions";
import {
  LIBRARY_CATEGORIES,
  LIBRARY_CATEGORY_LABELS,
  MESSAGE_TEMPLATE_LIBRARY,
  renderLibraryTemplate,
  type LibraryTemplate,
  type LibraryTemplateCategory,
} from "../template-library";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

/** A free-text placeholder whose key names a calendar date (e.g. "date",
 * "close_date", "open_date" — see template-library.ts) gets a real date
 * picker instead of a text field, so a message never carries an ambiguous,
 * inconsistently-typed date like "26 september". */
function isDatePlaceholder(key: string): boolean {
  return /date/i.test(key);
}

type Recipient = { id: string; name: string; phone: string | null };

/** Phase 1 of the template-library build plan (see BULK-TEMPLATE-CATALOG.md
 * at the repo root): browse a curated library of message templates, fill in
 * a few placeholders, and copy the finished text — no automated sending.
 *
 * Deliberately NOT wired into startBulkCommunication/processBulkCommunicationBatch
 * (../actions.ts) or any credit-consuming send path. Automating delivery
 * for any of these needs a real Meta-approved WhatsApp template per
 * template (see @/features/whatsapp/templates.ts's WHATSAPP_TEMPLATES —
 * none of these 15 exist there yet), which is an external approval process
 * this app's code cannot complete on its own. SMS/MSG91 is out of scope for
 * this feature entirely — the owner decision recorded in
 * BULK-TEMPLATE-CATALOG.md's build plan. Until a template is approved and
 * added to that registry, "copy the finished message" (or, per member, a
 * `wa.me` deep link the owner taps through themselves — a genuine
 * human-initiated WhatsApp message, which needs no Meta template approval
 * at all, same as RemindSheet.tsx's existing WhatsApp row) is the honest
 * capability this library can offer. */
export function MessageTemplateLibrary({ gymName }: { gymName: string }) {
  const [activeCategory, setActiveCategory] = useState<LibraryTemplateCategory>("general");
  const [openTemplate, setOpenTemplate] = useState<LibraryTemplate | null>(null);

  const visible = useMemo(
    () => MESSAGE_TEMPLATE_LIBRARY.filter((t) => t.category === activeCategory),
    [activeCategory],
  );

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-[15px]">Message library</h2>
        <span className="text-[10px] text-mute">{MESSAGE_TEMPLATE_LIBRARY.length} templates</span>
      </div>
      <p className="text-[11px] text-mute">
        Ready-made wording for common gym announcements. Fill it in, then copy one message or personalize it for a
        whole audience — sending it is up to you (WhatsApp, SMS, or anywhere else) until a template is approved for
        automatic delivery.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {LIBRARY_CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setActiveCategory(category)}
            className={`press-scale border-[1.5px] px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.06em] ${
              activeCategory === category ? "border-ink bg-ink text-paper" : "border-line text-mute"
            }`}
          >
            {LIBRARY_CATEGORY_LABELS[category]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {visible.map((template) => (
          <button
            key={template.slug}
            type="button"
            onClick={() => setOpenTemplate(template)}
            className="press-scale flex flex-col gap-1.5 border-[1.5px] border-line p-3.5 text-left hover:border-ink"
          >
            <span className="flex items-center gap-2">
              <TemplateIcon size={ICON_SIZE.nav} className="flex-shrink-0 text-mute" aria-hidden />
              <span className="text-[12.5px] font-bold">{template.name}</span>
            </span>
            <span className="text-[10.5px] text-mute">{template.description}</span>
          </button>
        ))}
      </div>

      {openTemplate ? (
        <TemplateComposerSheet template={openTemplate} gymName={gymName} onClose={() => setOpenTemplate(null)} />
      ) : null}
    </div>
  );
}

function TemplateComposerSheet({
  template,
  gymName,
  onClose,
}: {
  template: LibraryTemplate;
  gymName: string;
  onClose: () => void;
}) {
  const [audienceMode, setAudienceMode] = useState<"single" | "multiple">("single");
  const [memberName, setMemberName] = useState("");
  const [gym, setGym] = useState(gymName);
  const [values, setValues] = useState<Record<string, string>>({});
  // ISO ("YYYY-MM-DD") values backing the calendar inputs for date-shaped
  // placeholders — `values` itself holds the formatted "27 Sep 2026" text
  // that actually appears in the rendered message.
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  // "Multiple members" audience state.
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [loadingAll, setLoadingAll] = useState(false);
  const [audienceNote, setAudienceNote] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  function addRecipient(member: { id: string; name: string; phone: string | null }) {
    setRecipients((prev) => (prev.some((r) => r.id === member.id) ? prev : [...prev, member]));
    setQuery("");
    setResults([]);
  }

  function removeRecipient(id: string) {
    setRecipients((prev) => prev.filter((r) => r.id !== id));
  }

  async function addAllBranchMembers() {
    setLoadingAll(true);
    setAudienceNote(null);
    const result = await listAllBranchMembersForBroadcast();
    setLoadingAll(false);
    if (!result.ok) {
      setAudienceNote(result.error);
      return;
    }
    setRecipients((prev) => {
      const existing = new Set(prev.map((r) => r.id));
      const additions = result.members.filter((m) => !existing.has(m.id));
      return [...prev, ...additions];
    });
    setAudienceNote(
      result.truncated
        ? `Added the first ${result.members.length} members — this branch has more than that.`
        : `Added all ${result.members.length} members on this branch.`,
    );
  }

  const singleRendered = renderLibraryTemplate(template.body, { member_name: memberName, gym_name: gym, ...values });

  const recipientMessages = useMemo(
    () =>
      recipients.map((r) => ({
        recipient: r,
        message: renderLibraryTemplate(template.body, { member_name: r.name, gym_name: gym, ...values }),
      })),
    [recipients, template.body, gym, values],
  );

  return (
    <Sheet open onClose={onClose} eyebrow="Message library" title={template.name}>
      <div className="flex flex-col gap-3">
        <p className="text-[11px] text-mute">{template.description}</p>

        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setAudienceMode("single")}
            className={`press-scale flex-1 border-[1.5px] px-3 py-2 text-[11px] font-bold uppercase tracking-[0.06em] ${
              audienceMode === "single" ? "border-ink bg-ink text-paper" : "border-line text-mute"
            }`}
          >
            One message
          </button>
          <button
            type="button"
            onClick={() => setAudienceMode("multiple")}
            className={`press-scale flex-1 border-[1.5px] px-3 py-2 text-[11px] font-bold uppercase tracking-[0.06em] ${
              audienceMode === "multiple" ? "border-ink bg-ink text-paper" : "border-line text-mute"
            }`}
          >
            Multiple members
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {audienceMode === "single" ? (
            <input
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Member name (leave blank to fill in later)"
              className={fieldClass}
            />
          ) : null}
          <input value={gym} onChange={(e) => setGym(e.target.value)} placeholder="Gym name" className={fieldClass} />
        </div>

        {template.placeholders.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {template.placeholders.map((key) =>
              isDatePlaceholder(key) ? (
                <input
                  key={key}
                  type="date"
                  value={dateDrafts[key] ?? ""}
                  onChange={(e) => {
                    const iso = e.target.value;
                    setDateDrafts((prev) => ({ ...prev, [key]: iso }));
                    setValues((prev) => ({ ...prev, [key]: iso ? formatIsoDateForDisplay(iso) : "" }));
                  }}
                  aria-label={placeholderLabel(key)}
                  className={fieldClass}
                />
              ) : (
                <input
                  key={key}
                  value={values[key] ?? ""}
                  onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                  placeholder={placeholderLabel(key)}
                  className={fieldClass}
                />
              ),
            )}
          </div>
        ) : null}

        {audienceMode === "single" ? (
          <>
            <div className="whitespace-pre-wrap border-[1.5px] border-line bg-sand p-3.5 text-[12.5px] leading-relaxed">
              {singleRendered}
            </div>

            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(singleRendered);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  // Clipboard access can be blocked (non-secure context, denied
                  // permission) — the text is still visible above to copy by hand.
                }
              }}
              className="press-scale flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
            >
              {copied ? <ConfirmIcon size={ICON_SIZE.button} aria-hidden /> : <CopyIcon size={ICON_SIZE.button} aria-hidden />}
              {copied ? "Copied" : "Copy message"}
            </button>
          </>
        ) : (
          <AudiencePicker
            query={query}
            onQueryChange={handleQueryChange}
            results={results}
            searching={searching}
            recipients={recipients}
            onAdd={addRecipient}
            onRemove={removeRecipient}
            onAddAll={() => void addAllBranchMembers()}
            loadingAll={loadingAll}
            note={audienceNote}
            recipientMessages={recipientMessages}
          />
        )}
      </div>
    </Sheet>
  );
}

function AudiencePicker({
  query,
  onQueryChange,
  results,
  searching,
  recipients,
  onAdd,
  onRemove,
  onAddAll,
  loadingAll,
  note,
  recipientMessages,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  results: MemberSearchResult[];
  searching: boolean;
  recipients: Recipient[];
  onAdd: (member: Recipient) => void;
  onRemove: (id: string) => void;
  onAddAll: () => void;
  loadingAll: boolean;
  note: string | null;
  recipientMessages: { recipient: Recipient; message: string }[];
}) {
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function copyText(text: string, markCopied: () => void) {
    try {
      await navigator.clipboard.writeText(text);
      markCopied();
    } catch {
      // Clipboard access can be blocked — the text is still visible to copy by hand.
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3">
        <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search name, phone or member ID"
          className="min-h-[42px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
        />
      </label>

      {searching ? (
        <p className="text-center text-[11.5px] text-mute">Searching…</p>
      ) : results.length > 0 ? (
        <div className="flex flex-col border-[1.5px] border-line">
          {results.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onAdd({ id: m.id, name: m.name, phone: m.phone })}
              className="flex items-center gap-2.5 border-b border-line px-2.5 py-2 text-left last:border-b-0 hover:bg-sand/40"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[12.5px] font-bold">{m.name}</span>
                <span className="text-[10px] text-mute">{m.phone ?? "no phone"}</span>
              </span>
              <AddIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}

      <button
        type="button"
        onClick={onAddAll}
        disabled={loadingAll}
        className="press-scale flex min-h-[40px] items-center justify-center gap-2 border-[1.5px] border-ink text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-50"
      >
        <MembersIcon size={ICON_SIZE.button} aria-hidden />
        {loadingAll ? "Loading…" : "Add all members on this branch"}
      </button>
      {note ? <p className="text-[10.5px] text-mute">{note}</p> : null}

      {recipients.length === 0 ? (
        <p className="border-[1.5px] border-line px-3 py-6 text-center text-[11.5px] text-mute">
          No one added yet — search above or add everyone on this branch.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {recipients.map((r) => (
              <span
                key={r.id}
                className="flex items-center gap-1.5 border-[1.5px] border-line px-2 py-1 text-[11px] font-bold"
              >
                {r.name}
                <button type="button" onClick={() => onRemove(r.id)} aria-label={`Remove ${r.name}`}>
                  <CancelIcon size={12} aria-hidden />
                </button>
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              void copyText(
                recipientMessages.map(({ recipient, message }) => `${recipient.name}\n${message}`).join("\n\n---\n\n"),
                () => {
                  setCopiedAll(true);
                  setTimeout(() => setCopiedAll(false), 1500);
                },
              )
            }
            className="press-scale flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
          >
            {copiedAll ? <ConfirmIcon size={ICON_SIZE.button} aria-hidden /> : <CopyIcon size={ICON_SIZE.button} aria-hidden />}
            {copiedAll ? "Copied" : `Copy all ${recipients.length} messages`}
          </button>

          <div className="flex flex-col gap-1.5">
            {recipientMessages.map(({ recipient, message }) => {
              const digits = recipient.phone?.replace(/[^0-9]/g, "") ?? "";
              return (
                <div key={recipient.id} className="flex flex-col gap-1.5 border-[1.5px] border-line p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold">{recipient.name}</span>
                    <span className="text-[10px] text-mute">{recipient.phone ?? "no phone"}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-mute2">{message}</p>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(message, () => {
                          setCopiedId(recipient.id);
                          setTimeout(() => setCopiedId((id) => (id === recipient.id ? null : id)), 1500);
                        })
                      }
                      className="press-scale flex flex-1 items-center justify-center gap-1.5 border-[1.5px] border-line px-2 py-1.5 text-[10.5px] font-bold hover:border-ink"
                    >
                      {copiedId === recipient.id ? (
                        <ConfirmIcon size={12} aria-hidden />
                      ) : (
                        <CopyIcon size={12} aria-hidden />
                      )}
                      {copiedId === recipient.id ? "Copied" : "Copy"}
                    </button>
                    {digits ? (
                      <a
                        href={`https://wa.me/${digits}?text=${encodeURIComponent(message)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="press-scale flex flex-1 items-center justify-center gap-1.5 border-[1.5px] border-line px-2 py-1.5 text-[10.5px] font-bold hover:border-ink"
                      >
                        <WhatsAppIcon size={12} aria-hidden />
                        Open WhatsApp
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** Turns a snake_case placeholder key into a readable input label — e.g.
 * "offer_details" -> "Offer details". Small enough not to need a lookup
 * table alongside template-library.ts's own placeholder lists. */
function placeholderLabel(key: string): string {
  const words = key.split("_");
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}
