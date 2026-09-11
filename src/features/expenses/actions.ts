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
});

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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = parseMoney(parsed.data.amountRupees);
  if (amountMinor === null) return { error: AMOUNT_OUT_OF_RANGE };

  const gstEnabled = parsed.data.gstEnabled ?? false;
  const gstPercent = gstEnabled ? (parsed.data.gstPercent ?? null) : null;
  const gstAmountMinor = gstEnabled && gstPercent !== null ? Math.round((amountMinor * gstPercent) / 100) : 0;

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();
  const { error } = await supabase.from("expenses").insert({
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
    created_by: ctx.userId,
  });

  if (error) {
    return { error: `Couldn't record this expense: ${error.message}` };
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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = parseMoney(parsed.data.amountRupees);
  if (amountMinor === null) return { error: AMOUNT_OUT_OF_RANGE };

  const gstEnabled = parsed.data.gstEnabled ?? false;
  const gstPercent = gstEnabled ? (parsed.data.gstPercent ?? null) : null;
  const gstAmountMinor = gstEnabled && gstPercent !== null ? Math.round((amountMinor * gstPercent) / 100) : 0;

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();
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
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.expenseId);

  if (error) {
    return { error: `Couldn't update this expense: ${error.message}` };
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
  const { error } = await supabase
    .from("expenses")
    .delete()
    .eq("organization_id", ctx.organization.id)
    .eq("id", expenseId);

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
