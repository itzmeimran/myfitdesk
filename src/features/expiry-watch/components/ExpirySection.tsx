"use client";

import { useEffect, useState } from "react";
import { Select } from "@/components/Select";
import { readExpiryPage } from "../page-cache";
import { EXPIRY_PAGE_SIZE, type ExpiryPage, type ExpirySectionConfig } from "../sections";
import { ExpiryMemberRow } from "./ExpiryMemberRow";

export function ExpirySection({ section, scope, branchId, gymName, focus }: {
  section: ExpirySectionConfig; scope: string; branchId: string; gymName: string; focus?: string;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState({
    search: "", sort: section.id === "expired" ? "latest" : "oldest", page: 1, focus,
  });
  const [response, setResponse] = useState<{ key: string; data: ExpiryPage | null }>();
  const [retry, setRetry] = useState(0);
  const params = new URLSearchParams({
    branch: branchId, section: section.id, search: query.search, sort: query.sort, page: String(query.page),
  });
  if (query.focus) params.set("focus", query.focus);
  const key = params.toString();

  useEffect(() => {
    const search = input.trim();
    if (query.search === search) return;
    const timer = setTimeout(() => setQuery((q) => ({ ...q, search, page: 1, focus: undefined })), 300);
    return () => clearTimeout(timer);
  }, [input, query.search]);

  useEffect(() => {
    let active = true;
    readExpiryPage(scope, new URLSearchParams(key)).then(
      (data) => { if (active) setResponse({ key, data }); },
      () => { if (active) setResponse({ key, data: null }); },
    );
    return () => { active = false; };
  }, [scope, key, retry]);

  const data = response?.key === key ? response.data : undefined;
  useEffect(() => {
    if (query.focus && data?.rows.some((row) => row.subscriptionId === query.focus)) {
      document.getElementById("expiry-" + query.focus)?.scrollIntoView({ block: "center" });
    }
  }, [query.focus, data]);

  const buttonClass = "min-h-9 px-2 font-bold text-accent disabled:text-mute3";
  function go(page: number) {
    setQuery((q) => ({ ...q, page, focus: undefined }));
  }

  return (
    <section aria-labelledby={section.id} className="mt-5 flex flex-col">
      <div className="flex items-center justify-between border-b-[1.5px] border-line pb-2">
        <h2 id={section.id} className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">{section.title}</h2>
        <span className="text-[11px] font-bold text-mute">{data?.total}</span>
      </div>
      <div className="my-2 flex flex-wrap items-center gap-2">
        <input type="search" aria-label={`Search ${section.title}`} placeholder="Name, phone or member ID"
          maxLength={100} value={input} onChange={(event) => setInput(event.target.value)}
          className="min-h-9 min-w-40 flex-1 rounded border border-line bg-transparent px-2 text-sm" />
        {section.id !== "today" && (
          <Select size="compact" aria-label={`Sort ${section.title}`} value={query.sort}
            options={[
              { value: "latest", label: section.id === "expired" ? "Latest expired" : "Latest expiry first" },
              { value: "oldest", label: section.id === "expired" ? "Oldest expired" : "Soonest expiry first" },
            ]}
            onChange={(sort) => setQuery((q) => ({ ...q, sort, page: 1, focus: undefined }))} />
        )}
      </div>
      {data === undefined ? (
        <p role="status" className="py-4 text-center text-xs text-mute">Loading members…</p>
      ) : data === null ? (
        <p role="alert" className="text-center text-xs">Couldn’t load members. <button className={buttonClass}
          onClick={() => { setResponse(undefined); setRetry((n) => n + 1); }}>Try again</button></p>
      ) : data.total === 0 ? (
        <p role="status" className="py-5 text-center text-xs text-mute">{query.search ? "No members match your search." : section.empty}</p>
      ) : (
        <>
          <div className="flex flex-col divide-y-[1.5px] divide-line">
            {data.rows.map((member) => (
              <div key={member.subscriptionId} id={`expiry-${member.subscriptionId}`} className="scroll-mt-24">
                <ExpiryMemberRow member={member} gymName={gymName} branchId={branchId} showDetails={section.id !== "today"} />
              </div>
            ))}
          </div>
          <nav aria-label={`${section.title} pages`} className="flex items-center justify-between gap-2 border-t border-line py-2 text-xs">
            <span aria-live="polite">{(data.page - 1) * EXPIRY_PAGE_SIZE + 1}–{Math.min(data.page * EXPIRY_PAGE_SIZE, data.total)} of {data.total}</span>
            <span>
              <button className={buttonClass} disabled={data.page <= 1} onClick={() => go(data.page - 1)}>Previous</button>
              <button className={buttonClass} disabled={data.page * EXPIRY_PAGE_SIZE >= data.total} onClick={() => go(data.page + 1)}>Next</button>
            </span>
          </nav>
        </>
      )}
    </section>
  );
}
