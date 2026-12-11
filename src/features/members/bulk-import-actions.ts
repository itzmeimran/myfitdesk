"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toE164 } from "@/core/phone/normalize";
import { createMemberSchema } from "@/features/members/member-schema";
import { createNotification } from "@/features/notifications/create-notification";

export type ImportRowInput = { firstName: string; lastName: string; phone: string; email: string };
export type ImportRowResult = { row: number; ok: boolean; name: string; error: string | null };

// The trusted client (ImportMembersSheet.tsx) always calls this in chunks
// of 25 and caps a whole file at 2000 rows — this is defense-in-depth
// against a direct call to this action bypassing that UI, not the primary
// guard against a huge import.
const MAX_ROWS_PER_CALL = 100;

/**
 * Imports one chunk of already-parsed CSV rows (the client parses the file
 * and calls this in batches of ~25 for real incremental progress — see
 * ImportMembersSheet.tsx). Held to the exact same validation as
 * createMember (features/members/actions.ts) via the shared
 * createMemberSchema, but resolves getSessionContext() once for the whole
 * chunk instead of once per row. Deliberately doesn't send welcome emails
 * per row — CLAUDE.md's welcome-email trigger is a nice-to-have for a
 * single manual add, not something a 200-row import should fire off in
 * bulk.
 */
export async function bulkImportMembers(
  rows: ImportRowInput[],
  branchId: string,
  rowOffset: number,
): Promise<{ results: ImportRowResult[] }> {
  if (rows.length > MAX_ROWS_PER_CALL) {
    return {
      results: rows.map((r, i) => ({
        row: rowOffset + i,
        ok: false,
        name: `${r.firstName} ${r.lastName}`.trim(),
        error: `Too many rows in one request (max ${MAX_ROWS_PER_CALL}).`,
      })),
    };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) {
    return {
      results: rows.map((r, i) => ({
        row: rowOffset + i,
        ok: false,
        name: `${r.firstName} ${r.lastName}`.trim(),
        error: billingError,
      })),
    };
  }
  if (ctx.role === "trainer") {
    return {
      results: rows.map((r, i) => ({
        row: rowOffset + i,
        ok: false,
        name: `${r.firstName} ${r.lastName}`.trim(),
        error: "Only an owner or staff member can import members.",
      })),
    };
  }
  if (!ctx.branches.some((b) => b.id === branchId && b.status === "active")) {
    branchId = ctx.currentBranch?.id ?? branchId;
  }

  const supabase = await createClient();
  const results: ImportRowResult[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = rowOffset + i;
    const name = `${row.firstName} ${row.lastName}`.trim() || "(unnamed)";

    const parsed = createMemberSchema.safeParse({
      firstName: row.firstName,
      lastName: row.lastName,
      phone: row.phone,
      email: row.email,
      branchId,
    });
    if (!parsed.success) {
      results.push({ row: rowNumber, ok: false, name, error: parsed.error.issues[0]?.message ?? "Invalid row." });
      continue;
    }

    const phoneE164 = toE164(parsed.data.phone);
    if (!phoneE164) {
      results.push({ row: rowNumber, ok: false, name, error: "Not a valid mobile number." });
      continue;
    }

    const { error } = await supabase.rpc("import_gym_member", {
      p_org: ctx.organization.id, p_branch: branchId, p_first: parsed.data.firstName,
      p_last: parsed.data.lastName || null, p_phone: phoneE164, p_email: parsed.data.email || null,
    });

    if (error) {
      const message = error.code === "23505" ? "A member with this phone number already exists." : error.code === "42501" ? "Member import is restricted for this gym." : "Couldn't add this row.";
      results.push({ row: rowNumber, ok: false, name, error: message });
      continue;
    }

    results.push({ row: rowNumber, ok: true, name, error: null });
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  return { results };
}

/** Called once by the client after every chunk has finished (not per
 * chunk) — a single summary notification for the whole import, not one per
 * batch or per row. */
export async function notifyCsvImportCompleted(successCount: number, failCount: number): Promise<void> {
  const ctx = await getSessionContext();
  if (billingWriteError(ctx)) return;
  const supabase = await createClient();
  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: ctx.currentBranch?.id ?? null,
    type: "csv_import_completed",
    title: "Member import completed",
    description: `${successCount} added${failCount > 0 ? `, ${failCount} failed` : ""}`,
    createdBy: ctx.userId,
  });
}
