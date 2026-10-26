"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { SearchableSelect } from "@/components/SearchableSelect";
import { FaceScanIcon, LinkIcon } from "@/core/ui/icons";
import { linkUnassignedEnrollmentId, searchMembersForEnrollment, type EnrollmentMemberChoice } from "../actions";
import { linkedMessage, unassignedNote, unassignedRowKey, type UnassignedEnrollmentId } from "../unassigned-ids";

/** The two calls the list makes. Real ones by default; a preview or test can supply its own. */
export type UnassignedIdsApi = {
  search(query: string, deviceId?: string): Promise<EnrollmentMemberChoice[]>;
  link(enrollmentId: string, memberId: string, deviceId?: string): Promise<{ error: string | null }>;
};

const realApi: UnassignedIdsApi = { search: searchMembersForEnrollment, link: linkUnassignedEnrollmentId };

const PROMPT = "Type a name, phone or member ID.";

/**
 * IDs the device holds that nobody owns, each with a member search and a
 * Link button. A linked row leaves the list at once and the page refreshes
 * behind it, so the member's profile and this list agree.
 */
export function UnassignedEnrollmentIds({
  rows,
  timeZone,
  api = realApi,
}: {
  rows: UnassignedEnrollmentId[];
  timeZone: string;
  api?: UnassignedIdsApi;
}) {
  const [done, setDone] = useState<Record<string, string>>({});
  const open = rows.filter((row) => !(unassignedRowKey(row) in done));

  if (rows.length === 0) {
    return (
      <p className="border-[1.5px] border-line px-4 py-5 text-[12.5px] text-mute">
        Every ID the device has reported is linked to someone.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {Object.entries(done).map(([id, message]) => (
        <p key={id} role="status" className="border-[1.5px] border-positive bg-on-positive px-3.5 py-2.5 text-[12.5px] font-medium text-ink">
          {message}
        </p>
      ))}
      {open.length > 0 ? (
        <ul className="flex flex-col border-[1.5px] border-line bg-paper">
          {open.map((row) => (
            <UnassignedRow
              key={unassignedRowKey(row)}
              row={row}
              timeZone={timeZone}
              api={api}
              onLinked={(memberName) => setDone((prev) => ({ ...prev, [unassignedRowKey(row)]: linkedMessage(row.enrollmentId, memberName) }))}
            />
          ))}
        </ul>
      ) : null}
      <p className="text-[11.5px] leading-relaxed text-mute">
        Linking only tells MyFitDesk whose ID this is, so their check-ins from now on appear on their profile. Check-ins the device sent
        before the link weren&rsquo;t stored, so they aren&rsquo;t added. Nothing changes on the device.
      </p>
    </div>
  );
}

function UnassignedRow({
  row,
  timeZone,
  api,
  onLinked,
}: {
  row: UnassignedEnrollmentId;
  timeZone: string;
  api: UnassignedIdsApi;
  onLinked: (memberName: string) => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<EnrollmentMemberChoice[]>([]);
  const [selected, setSelected] = useState<EnrollmentMemberChoice | null>(null);
  const [status, setStatus] = useState(PROMPT);
  const [error, setError] = useState<string | null>(null);
  const [pending, startLink] = useTransition();
  const revision = useRef(0);

  const onSearch = useCallback((next: string) => {
    setQuery(next);
    setResults([]);
    setStatus(next.trim() ? "Searching members…" : PROMPT);
  }, []);

  useEffect(() => {
    const current = ++revision.current;
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        setResults([]);
        setStatus(PROMPT);
        return;
      }
      try {
        const found = await api.search(query, row.deviceId);
        if (current !== revision.current) return;
        setResults(found);
        setStatus("No members available for this device match this search.");
      } catch {
        if (current !== revision.current) return;
        setResults([]);
        setStatus("Couldn't search members. Try again.");
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      revision.current += 1;
    };
  }, [query, api, row.deviceId]);

  const choices = selected ? [selected, ...results.filter((m) => m.id !== selected.id)] : results;

  const link = () => {
    if (!selected) return;
    setError(null);
    startLink(async () => {
      try {
        const result = await api.link(row.enrollmentId, selected.id, row.deviceId);
        if (result.error) {
          setError(result.error);
          return;
        }
        onLinked(selected.name);
        router.refresh();
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
    });
  };

  return (
    <li className="flex flex-col gap-2.5 border-t border-line px-3.5 py-3.5 first:border-t-0 md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex items-center gap-2 text-[14px] font-bold text-ink">
          <span>ID {row.enrollmentId}</span>
          {row.deviceLabel ? <span className="text-[11.5px] font-medium text-mute">{row.deviceLabel}</span> : null}
          {row.faceEnrolled ? (
            <span className="flex items-center gap-1 text-[11.5px] font-bold text-positive">
              <FaceScanIcon size={13} aria-hidden /> Face on file
            </span>
          ) : null}
        </p>
        <p className="text-[11.5px] leading-snug text-mute">{unassignedNote(row, timeZone)}</p>
        {error ? (
          <p role="alert" className="pt-1 text-[11.5px] font-medium text-accent">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center md:w-[420px]">
        <div className="min-w-0 flex-1">
          <SearchableSelect
            aria-label={`Member for ID ${row.enrollmentId}`}
            placeholder="Choose a member"
            searchPlaceholder="Name, phone or member ID"
            remoteSearch
            onSearchChange={onSearch}
            value={selected?.id ?? ""}
            onChange={(id) => setSelected(choices.find((m) => m.id === id) ?? null)}
            options={choices.map((m) => ({ value: m.id, label: m.name, hint: [m.memberCode, m.phone].filter(Boolean).join(" · ") }))}
            emptyMessage={status}
            noResultsMessage={status}
            disabled={pending}
          />
        </div>
        <Button variant="primary" size="sm" icon={LinkIcon} pending={pending} pendingLabel="Linking…" disabled={!selected} onClick={link}>
          Link to member
        </Button>
      </div>
    </li>
  );
}
