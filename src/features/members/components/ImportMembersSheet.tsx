"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ImportIcon, BackIcon, ConfirmIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { parseCsv } from "@/core/csv/parse";
import { toE164 } from "@/core/phone/normalize";
import { bulkImportMembers, notifyCsvImportCompleted, type ImportRowResult } from "@/features/members/bulk-import-actions";

type PreviewRow = {
  row: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  valid: boolean;
  reason: string | null;
};

const CHUNK_SIZE = 25;
const EXPECTED_HEADERS = ["name", "phone", "email"];
// No cap existed before this — a huge CSV would parse fine client-side but
// then fire hundreds of sequential 25-row server-action calls, tying up
// the browser tab and the DB for however long that takes with no way to
// cancel. Comfortably above any real single-branch member count while
// still bounding the worst case.
const MAX_IMPORT_ROWS = 2000;

function splitName(fullName: string): { firstName: string; lastName: string } {
  const [firstName, ...rest] = fullName.trim().split(/\s+/);
  return { firstName: firstName ?? "", lastName: rest.join(" ") };
}

function validateRow(firstName: string, phone: string, email: string): string | null {
  if (!firstName.trim()) return "Missing name.";
  if (!phone.trim()) return "Missing phone.";
  if (!toE164(phone.trim())) return "Not a valid mobile number.";
  if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return "Not a valid email.";
  return null;
}

export function ImportMembersSheet({ branchId }: { branchId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"pick" | "preview" | "importing" | "done">("pick");
  const [fileError, setFileError] = useState<string | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<ImportRowResult[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validRows = rows.filter((r) => r.valid);
  const invalidRows = rows.filter((r) => !r.valid);

  function close() {
    setOpen(false);
    setStage("pick");
    setFileError(null);
    setRows([]);
    setProgress(0);
    setResults([]);
  }

  async function handleFile(file: File) {
    setFileError(null);
    const text = await file.text();
    const parsedRows = parseCsv(text);
    if (parsedRows.length === 0) {
      setFileError("That file looks empty.");
      return;
    }

    const header = parsedRows[0].map((h) => h.trim().toLowerCase());
    const nameIdx = header.indexOf("name");
    const phoneIdx = header.indexOf("phone");
    const emailIdx = header.indexOf("email");
    if (nameIdx === -1 || phoneIdx === -1) {
      setFileError(`Expected a header row with ${EXPECTED_HEADERS.join(", ")} — found: ${header.join(", ") || "(none)"}.`);
      return;
    }

    const dataRows = parsedRows.slice(1);
    if (dataRows.length > MAX_IMPORT_ROWS) {
      setFileError(
        `This file has ${dataRows.length} rows — imports are capped at ${MAX_IMPORT_ROWS} at a time. Split it into smaller files.`,
      );
      return;
    }

    const preview: PreviewRow[] = dataRows.map((cells, i) => {
      const { firstName, lastName } = splitName(cells[nameIdx] ?? "");
      const phone = cells[phoneIdx] ?? "";
      const email = emailIdx !== -1 ? (cells[emailIdx] ?? "") : "";
      const reason = validateRow(firstName, phone, email);
      return { row: i + 2, firstName, lastName, phone, email, valid: reason === null, reason };
    });

    setRows(preview);
    setStage("preview");
  }

  async function handleImport() {
    setStage("importing");
    const toImport = validRows;
    const allResults: ImportRowResult[] = [];
    for (let i = 0; i < toImport.length; i += CHUNK_SIZE) {
      const chunk = toImport.slice(i, i + CHUNK_SIZE);
      const { results: chunkResults } = await bulkImportMembers(
        chunk.map((r) => ({ firstName: r.firstName, lastName: r.lastName, phone: r.phone, email: r.email })),
        branchId,
        chunk[0].row,
      );
      allResults.push(...chunkResults);
      setProgress(Math.min(i + CHUNK_SIZE, toImport.length));
      setResults([...allResults]);
    }
    const successCount = allResults.filter((r) => r.ok).length;
    const failCount = allResults.filter((r) => !r.ok).length;
    if (successCount > 0) {
      await notifyCsvImportCompleted(successCount, failCount);
    }
    router.refresh();
    setStage("done");
  }

  const successCount = results.filter((r) => r.ok).length;
  const failCount = results.filter((r) => !r.ok).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-ink px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink transition hover:bg-ink hover:text-hi"
      >
        <ImportIcon size={ICON_SIZE.button} aria-hidden />
        Import CSV
      </button>

      <Sheet open={open} onClose={close} eyebrow="Members" title="Import members">
        {stage === "pick" ? (
          <div className="flex flex-col gap-3">
            <p className="text-[12.5px] leading-relaxed text-mute">
              Upload a CSV with a header row of <code className="font-bold text-ink">Name, Phone, Email</code>{" "}
              — Email is optional. Each row is validated with the same rules as adding a member by hand.
            </p>
            <div className="border-[1.5px] border-line bg-sand p-3 text-[11px] leading-relaxed text-mute">
              <div className="font-bold text-ink">Example</div>
              <code className="block whitespace-pre">{`Name,Phone,Email\nMeera Joshi,9876543210,meera@example.com\nRahul Verma,9123456780,`}</code>
            </div>
            {fileError ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {fileError}
              </p>
            ) : null}
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 bg-hi py-3 text-[13px] font-bold text-ink transition hover:bg-ink hover:text-hi"
            >
              <ImportIcon size={ICON_SIZE.button} aria-hidden />
              Choose CSV file
            </button>
          </div>
        ) : null}

        {stage === "preview" ? (
          <div className="flex flex-col gap-3">
            <div className="flex gap-2.5">
              <div className="flex-1 border-[1.5px] border-line p-2.5">
                <span className="block text-[9px] font-bold uppercase tracking-[0.1em] text-mute">Valid</span>
                <span className="font-display text-[19px]">{validRows.length}</span>
              </div>
              <div className="flex-1 border-[1.5px] border-line p-2.5">
                <span className="block text-[9px] font-bold uppercase tracking-[0.1em] text-mute">Invalid</span>
                <span className="font-display text-[19px] text-accent">{invalidRows.length}</span>
              </div>
            </div>
            <div className="flex max-h-[240px] flex-col overflow-y-auto border-[1.5px] border-line">
              {rows.map((r) => (
                <div key={r.row} className="flex items-center gap-2 border-b border-line px-2.5 py-2 last:border-b-0">
                  <span className="w-6 flex-shrink-0 text-[10px] text-mute">{r.row}</span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-bold">
                    {r.firstName} {r.lastName}
                  </span>
                  {r.valid ? (
                    <span className="flex-shrink-0 bg-sand px-1.5 py-0.5 text-[9px] font-bold uppercase text-ink">OK</span>
                  ) : (
                    <span className="flex-shrink-0 truncate text-[9.5px] font-bold uppercase text-accent">{r.reason}</span>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStage("pick")}
                className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
              >
                <BackIcon size={ICON_SIZE.button} aria-hidden />
                Back
              </button>
              <button
                type="button"
                disabled={validRows.length === 0}
                onClick={handleImport}
                className="flex flex-[2] items-center justify-center gap-2 bg-hi py-3 text-[13px] font-bold text-ink disabled:opacity-60"
              >
                <ImportIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
                Import {validRows.length} member{validRows.length === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        ) : null}

        {stage === "importing" ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="font-display text-lg">
              Importing {progress} / {validRows.length}
            </span>
            <div className="h-1.5 w-full bg-line">
              <div
                className="h-full bg-ink transition-[width]"
                style={{ width: `${validRows.length ? (progress / validRows.length) * 100 : 0}%` }}
              />
            </div>
          </div>
        ) : null}

        {stage === "done" ? (
          <div className="flex flex-col gap-3">
            <div className="scale-in flex flex-col items-center gap-2 py-4 text-center">
              <span className="flex h-14 w-14 items-center justify-center bg-hi text-ink">
                <ConfirmIcon size={26} aria-hidden />
              </span>
              <span className="font-display text-lg">Import complete</span>
              <p className="text-[12.5px] text-mute">
                {successCount} added{failCount > 0 ? `, ${failCount} failed` : ""}.
              </p>
            </div>
            {failCount > 0 ? (
              <div className="flex max-h-[180px] flex-col overflow-y-auto border-[1.5px] border-line">
                {results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <div key={r.row} className="flex items-center gap-2 border-b border-line px-2.5 py-2 last:border-b-0">
                      <span className="w-6 flex-shrink-0 text-[10px] text-mute">{r.row}</span>
                      <span className="min-w-0 flex-1 truncate text-[12px] font-bold">{r.name}</span>
                      <span className="flex-shrink-0 truncate text-[9.5px] font-bold uppercase text-accent">
                        {r.error}
                      </span>
                    </div>
                  ))}
              </div>
            ) : null}
            <button
              type="button"
              onClick={close}
              className="flex items-center justify-center gap-2 bg-ink py-3 text-[13px] font-bold text-hi"
            >
              <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
              Done
            </button>
          </div>
        ) : null}
      </Sheet>
    </>
  );
}
