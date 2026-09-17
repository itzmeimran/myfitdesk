"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import {
  AMOUNT_OUT_OF_RANGE,
  gstPercentField,
  isAcceptableAmountMinor,
  labelField,
  lineField,
  moneyInputField,
} from "@/core/validation/limits";
import { isSalaryCategory } from "./categories";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { processIdCardImage } from "@/core/storage/process-id-card-image";
import {
  expenseReceiptKey,
  uploadExpenseReceipt,
  deleteExpenseReceiptObject,
} from "@/core/storage/expense-receipt-storage";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

function parseMoney(raw: string): number | null {
  const minor = toMinorUnits(raw);
  if (minor === null || minor < 0 || !isAcceptableAmountMinor(minor)) return null;
  return minor;
}

function requireOwner(role: string): string | null {
  return role === "owner" ? null : "Only an owner can manage expenses.";
}

const expenseSchema = z.object({
  category: labelField("Choose or enter a category."),
  amountRupees: moneyInputField("Enter an amount."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
  expenseDate: z.string().min(1, "Enter a date."),
  vendor: lineField(120).optional(),
  paymentMethod: z.enum(["cash", "upi", "card", "bank_transfer", "cheque"]).nullish(),
  description: lineField(200).optional(),
  notes: lineField(500).optional(),
  payeeStaffMembershipId: z.string().uuid().nullish(),
});

/** Resolves the real name to snapshot onto `expenses.payee_name` — the same
 * "record survives the source row" reasoning as `plan_name_snapshot`, so a
 * later-removed staff member's name still reads correctly on old expenses.
 * Owner-only callers only (RLS already restricts `staff_memberships` to
 * owner-or-self; every caller here has already passed `requireOwner`). */
async function resolvePayeeName(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  staffMembershipId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("staff_memberships")
    .select("first_name, last_name")
    .eq("organization_id", organizationId)
    .eq("id", staffMembershipId)
    .maybeSingle();
  if (!data) return null;
  const full = [data.first_name, data.last_name].filter(Boolean).join(" ").trim();
  return full || null;
}

/** A PDF is stored as-is (Sharp cannot process one); an image is compressed
 * the same way a member ID card is. Returns `null` for "no file chosen" —
 * the browser hands back a zero-byte File for an empty file input, not
 * `null`, so size is what actually distinguishes the two. */
async function processReceiptFile(
  file: File,
): Promise<{ buffer: Buffer; contentType: string; ext: "webp" | "pdf" } | { error: string } | null> {
  if (file.size === 0) return null;
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf && !file.type.startsWith("image/")) {
    return { error: "Choose a JPG, PNG or PDF file." };
  }
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return { error: `File size must be less than ${AVATAR_MAX_SIZE_LABEL}.` };
  }
  if (isPdf) {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return { error: "That doesn't look like a valid PDF." };
    }
    return { buffer, contentType: "application/pdf", ext: "pdf" };
  }
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const processed = await processIdCardImage(bytes);
    return { buffer: processed.buffer, contentType: processed.contentType, ext: "webp" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't process this image." };
  }
}

export type ExpenseFormState = { error: string | null };

export async function createExpense(_prev: ExpenseFormState, formData: FormData): Promise<ExpenseFormState> {
  const parsed = expenseSchema.safeParse({
    category: formData.get("category"),
    amountRupees: formData.get("amountRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
    expenseDate: formData.get("expenseDate"),
    vendor: formData.get("vendor") || undefined,
    paymentMethod: formData.get("paymentMethod") || null,
    description: formData.get("description") || undefined,
    notes: formData.get("notes") || undefined,
    payeeStaffMembershipId: formData.get("payeeStaffMembershipId") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = parseMoney(parsed.data.amountRupees);
  if (amountMinor === null) return { error: AMOUNT_OUT_OF_RANGE };

  const gstEnabled = parsed.data.gstEnabled ?? false;
  const gstPercent = gstEnabled ? (parsed.data.gstPercent ?? null) : null;
  const gstAmountMinor = gstEnabled && gstPercent !== null ? Math.round((amountMinor * gstPercent) / 100) : 0;

  if (isSalaryCategory(parsed.data.category) && !parsed.data.payeeStaffMembershipId) {
    return { error: "Choose who this salary was paid to." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const receiptFile = formData.get("receipt");
  const processedReceipt =
    receiptFile instanceof File ? await processReceiptFile(receiptFile) : null;
  if (processedReceipt && "error" in processedReceipt) {
    return { error: processedReceipt.error };
  }

  const supabase = await createClient();

  const payeeName = parsed.data.payeeStaffMembershipId
    ? await resolvePayeeName(supabase, ctx.organization.id, parsed.data.payeeStaffMembershipId)
    : null;

  const { data: inserted, error } = await supabase
    .from("expenses")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      category: parsed.data.category,
      amount_minor: amountMinor,
      gst_enabled: gstEnabled,
      gst_percent: gstPercent,
      gst_amount_minor: gstAmountMinor,
      total_amount_minor: amountMinor + gstAmountMinor,
      currency: ctx.organization.default_currency,
      expense_date: parsed.data.expenseDate,
      vendor: parsed.data.vendor || null,
      payment_method: parsed.data.paymentMethod || null,
      description: parsed.data.description || null,
      notes: parsed.data.notes || null,
      payee_staff_membership_id: parsed.data.payeeStaffMembershipId || null,
      payee_name: payeeName,
      created_by: ctx.userId,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    return { error: `Couldn't record this expense: ${error?.message ?? "unknown error"}` };
  }

  // Uploaded only now that a real expense id exists (same deferred-upload
  // reasoning as a member's avatar/ID card) — the expense itself is already
  // saved either way, so a failed receipt upload is surfaced without
  // discarding the expense record.
  if (processedReceipt) {
    const key = expenseReceiptKey(ctx.organization.id, inserted.id, processedReceipt.ext);
    const { error: uploadError } = await uploadExpenseReceipt(
      supabase,
      key,
      processedReceipt.buffer,
      processedReceipt.contentType,
    );
    if (uploadError) {
      revalidatePath("/dashboard/expenses");
      return { error: `Expense recorded, but the receipt couldn't be uploaded: ${uploadError}` };
    }
    await supabase
      .from("expenses")
      .update({ receipt_url: key, receipt_path: key })
      .eq("organization_id", ctx.organization.id)
      .eq("id", inserted.id);
  }

  revalidatePath("/dashboard/expenses");
  revalidatePath("/dashboard/reports");
  return { error: null };
}

const updateExpenseSchema = expenseSchema.extend({ expenseId: z.string().uuid() });

export async function updateExpense(_prev: ExpenseFormState, formData: FormData): Promise<ExpenseFormState> {
  const parsed = updateExpenseSchema.safeParse({
    expenseId: formData.get("expenseId"),
    category: formData.get("category"),
    amountRupees: formData.get("amountRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
    expenseDate: formData.get("expenseDate"),
    vendor: formData.get("vendor") || undefined,
    paymentMethod: formData.get("paymentMethod") || null,
    description: formData.get("description") || undefined,
    notes: formData.get("notes") || undefined,
    payeeStaffMembershipId: formData.get("payeeStaffMembershipId") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = parseMoney(parsed.data.amountRupees);
  if (amountMinor === null) return { error: AMOUNT_OUT_OF_RANGE };

  const gstEnabled = parsed.data.gstEnabled ?? false;
  const gstPercent = gstEnabled ? (parsed.data.gstPercent ?? null) : null;
  const gstAmountMinor = gstEnabled && gstPercent !== null ? Math.round((amountMinor * gstPercent) / 100) : 0;

  if (isSalaryCategory(parsed.data.category) && !parsed.data.payeeStaffMembershipId) {
    return { error: "Choose who this salary was paid to." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const removeReceipt = formData.get("removeReceipt") === "on";
  const receiptFile = formData.get("receipt");
  const processedReceipt =
    !removeReceipt && receiptFile instanceof File ? await processReceiptFile(receiptFile) : null;
  if (processedReceipt && "error" in processedReceipt) {
    return { error: processedReceipt.error };
  }

  const supabase = await createClient();

  const { data: existing } = await supabase
    .from("expenses")
    .select("receipt_path")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.expenseId)
    .maybeSingle();
  const oldReceiptPath = existing?.receipt_path ?? null;

  const payeeName = parsed.data.payeeStaffMembershipId
    ? await resolvePayeeName(supabase, ctx.organization.id, parsed.data.payeeStaffMembershipId)
    : null;

  let newReceiptKey: string | null | undefined; // undefined = leave column untouched
  if (processedReceipt) {
    newReceiptKey = expenseReceiptKey(ctx.organization.id, parsed.data.expenseId, processedReceipt.ext);
    const { error: uploadError } = await uploadExpenseReceipt(
      supabase,
      newReceiptKey,
      processedReceipt.buffer,
      processedReceipt.contentType,
    );
    if (uploadError) return { error: `Couldn't upload the receipt: ${uploadError}` };
  } else if (removeReceipt) {
    newReceiptKey = null;
  }

  const { error } = await supabase
    .from("expenses")
    .update({
      category: parsed.data.category,
      amount_minor: amountMinor,
      gst_enabled: gstEnabled,
      gst_percent: gstPercent,
      gst_amount_minor: gstAmountMinor,
      total_amount_minor: amountMinor + gstAmountMinor,
      expense_date: parsed.data.expenseDate,
      vendor: parsed.data.vendor || null,
      payment_method: parsed.data.paymentMethod || null,
      description: parsed.data.description || null,
      notes: parsed.data.notes || null,
      payee_staff_membership_id: parsed.data.payeeStaffMembershipId || null,
      payee_name: payeeName,
      ...(newReceiptKey !== undefined ? { receipt_url: newReceiptKey, receipt_path: newReceiptKey } : {}),
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.expenseId);

  if (error) {
    if (processedReceipt && newReceiptKey) await deleteExpenseReceiptObject(supabase, newReceiptKey);
    return { error: `Couldn't update this expense: ${error.message}` };
  }

  // Best-effort — an orphaned object left behind by a replace/remove is a
  // log line, never a user-facing error (same convention as every other
  // storage module here).
  if (newReceiptKey !== undefined && oldReceiptPath && oldReceiptPath !== newReceiptKey) {
    await deleteExpenseReceiptObject(supabase, oldReceiptPath);
  }

  revalidatePath("/dashboard/expenses");
  revalidatePath("/dashboard/reports");
  return { error: null };
}

export async function deleteExpense(formData: FormData): Promise<void> {
  const expenseId = z.string().uuid().parse(formData.get("expenseId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") throw new Error("Only an owner can manage expenses.");

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("expenses")
    .select("receipt_path")
    .eq("organization_id", ctx.organization.id)
    .eq("id", expenseId)
    .maybeSingle();

  const { error } = await supabase
    .from("expenses")
    .delete()
    .eq("organization_id", ctx.organization.id)
    .eq("id", expenseId);

  // Unlike a member's avatar/ID card, an expense is hard-deleted (no
  // restore), so there's no reason to keep the receipt object around.
  if (!error && existing?.receipt_path) {
    await deleteExpenseReceiptObject(supabase, existing.receipt_path);
  }

  if (error) throw new Error(`Couldn't remove this expense: ${error.message}`);

  revalidatePath("/dashboard/expenses");
  revalidatePath("/dashboard/reports");
}

const recurringSchema = z.object({
  category: labelField("Choose or enter a category."),
  amountRupees: moneyInputField("Enter an amount."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
  frequency: z.enum(["weekly", "monthly", "yearly"]),
  startDate: z.string().min(1, "Enter a start date."),
  endDate: z.string().nullish(),
  vendor: lineField(120).optional(),
  description: lineField(200).optional(),
});

export type RecurringExpenseFormState = { error: string | null };

export async function createRecurringExpense(
  _prev: RecurringExpenseFormState,
  formData: FormData,
): Promise<RecurringExpenseFormState> {
  const parsed = recurringSchema.safeParse({
    category: formData.get("category"),
    amountRupees: formData.get("amountRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
    frequency: formData.get("frequency"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate") || null,
    vendor: formData.get("vendor") || undefined,
    description: formData.get("description") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = parseMoney(parsed.data.amountRupees);
  if (amountMinor === null) return { error: AMOUNT_OUT_OF_RANGE };
  if (parsed.data.endDate && parsed.data.endDate < parsed.data.startDate) {
    return { error: "The end date can't be before the start date." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();
  const { error } = await supabase.from("recurring_expenses").insert({
    organization_id: ctx.organization.id,
    branch_id: ctx.currentBranch.id,
    category: parsed.data.category,
    amount_minor: amountMinor,
    gst_enabled: parsed.data.gstEnabled ?? false,
    gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
    currency: ctx.organization.default_currency,
    frequency: parsed.data.frequency,
    start_date: parsed.data.startDate,
    end_date: parsed.data.endDate || null,
    vendor: parsed.data.vendor || null,
    description: parsed.data.description || null,
    created_by: ctx.userId,
  });

  if (error) {
    return { error: `Couldn't create this recurring expense: ${error.message}` };
  }

  revalidatePath("/dashboard/expenses");
  return { error: null };
}

export async function toggleRecurringExpense(formData: FormData): Promise<void> {
  const recurringExpenseId = z.string().uuid().parse(formData.get("recurringExpenseId"));
  const active = formData.get("active") === "true";
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") throw new Error("Only an owner can manage expenses.");

  const supabase = await createClient();
  const { error } = await supabase
    .from("recurring_expenses")
    .update({ active })
    .eq("organization_id", ctx.organization.id)
    .eq("id", recurringExpenseId);

  if (error) throw new Error(`Couldn't update this recurring expense: ${error.message}`);

  revalidatePath("/dashboard/expenses");
}
