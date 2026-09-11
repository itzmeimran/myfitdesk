"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import { isMissingFunctionError } from "@/core/db/missing-table";
import {
  AMOUNT_OUT_OF_RANGE,
  gstPercentField,
  isAcceptableAmountMinor,
  labelField,
  lineField,
  moneyInputField,
  quantityField,
} from "@/core/validation/limits";

function parseMoney(raw: string): number | null {
  const minor = toMinorUnits(raw);
  if (minor === null || minor < 0 || !isAcceptableAmountMinor(minor)) return null;
  return minor;
}

const productFieldsSchema = z.object({
  name: labelField("Name this product."),
  category: lineField(80).optional(),
  sku: lineField(60).optional(),
  description: lineField(500).optional(),
  supplier: lineField(120).optional(),
  purchasePriceRupees: moneyInputField("Enter a purchase price."),
  sellingPriceRupees: moneyInputField("Enter a selling price."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
  lowStockThreshold: z.coerce.number().int().min(0).max(100_000).optional(),
  expiryDate: z.string().nullish(),
});

export type ProductFormState = { error: string | null };

/** Creates a product. An "opening stock" quantity (optional — most products
 * start at zero and get their first stock via a real purchase) is recorded
 * as a genuine purchase transaction through record_inventory_purchase, not
 * as a bare `current_stock` value on insert — even the very first unit of
 * stock has a ledger row, per this module's own "never a bare editable
 * number" rule. */
export async function createProduct(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const parsed = productFieldsSchema.safeParse({
    name: formData.get("name"),
    category: formData.get("category") || undefined,
    sku: formData.get("sku") || undefined,
    description: formData.get("description") || undefined,
    supplier: formData.get("supplier") || undefined,
    purchasePriceRupees: formData.get("purchasePriceRupees"),
    sellingPriceRupees: formData.get("sellingPriceRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
    lowStockThreshold: formData.get("lowStockThreshold") || undefined,
    expiryDate: formData.get("expiryDate") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const purchasePriceMinor = parseMoney(parsed.data.purchasePriceRupees);
  const sellingPriceMinor = parseMoney(parsed.data.sellingPriceRupees);
  if (purchasePriceMinor === null || sellingPriceMinor === null) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  const openingStockRaw = formData.get("openingStock");
  const openingStock = openingStockRaw ? Number(openingStockRaw) : 0;
  if (!Number.isFinite(openingStock) || openingStock < 0 || !Number.isInteger(openingStock)) {
    return { error: "Opening stock must be a whole number." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "This organization has no branch to attach a product to yet." };
  if (ctx.role !== "owner") return { error: "Only an owner can manage inventory products." };

  const supabase = await createClient();
  const { data: product, error } = await supabase
    .from("inventory_products")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      name: parsed.data.name,
      category: parsed.data.category || null,
      sku: parsed.data.sku || null,
      description: parsed.data.description || null,
      supplier: parsed.data.supplier || null,
      purchase_price_minor: purchasePriceMinor,
      selling_price_minor: sellingPriceMinor,
      currency: ctx.organization.default_currency,
      gst_enabled: parsed.data.gstEnabled ?? false,
      gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
      low_stock_threshold: parsed.data.lowStockThreshold ?? 5,
      expiry_date: parsed.data.expiryDate || null,
      created_by: ctx.userId,
    })
    .select("id")
    .single();

  if (error || !product) {
    return { error: `Couldn't create this product: ${error?.message ?? "unknown error"}` };
  }

  if (openingStock > 0) {
    const { error: purchaseError } = await supabase.rpc("record_inventory_purchase", {
      p_organization_id: ctx.organization.id,
      p_branch_id: ctx.currentBranch.id,
      p_product_id: product.id,
      p_quantity: openingStock,
      p_unit_cost_minor: purchasePriceMinor,
      p_gst_percent: null,
      p_supplier: parsed.data.supplier || null,
      p_purchase_date: null,
      p_reference: "Opening stock",
      p_notes: null,
    });
    if (purchaseError) {
      return {
        error: `Product created, but recording opening stock failed: ${purchaseError.message}. Add it as a purchase from the product page instead.`,
      };
    }
  }

  revalidatePath("/dashboard/inventory");
  return { error: null };
}

const updateProductSchema = productFieldsSchema.extend({ productId: z.string().uuid() });

/** Edits the catalogue entry only — never current_stock/average_cost_minor,
 * which are owned exclusively by the record_inventory_* functions. */
export async function updateProduct(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const parsed = updateProductSchema.safeParse({
    productId: formData.get("productId"),
    name: formData.get("name"),
    category: formData.get("category") || undefined,
    sku: formData.get("sku") || undefined,
    description: formData.get("description") || undefined,
    supplier: formData.get("supplier") || undefined,
    purchasePriceRupees: formData.get("purchasePriceRupees"),
    sellingPriceRupees: formData.get("sellingPriceRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
    lowStockThreshold: formData.get("lowStockThreshold") || undefined,
    expiryDate: formData.get("expiryDate") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const purchasePriceMinor = parseMoney(parsed.data.purchasePriceRupees);
  const sellingPriceMinor = parseMoney(parsed.data.sellingPriceRupees);
  if (purchasePriceMinor === null || sellingPriceMinor === null) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can manage inventory products." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("inventory_products")
    .update({
      name: parsed.data.name,
      category: parsed.data.category || null,
      sku: parsed.data.sku || null,
      description: parsed.data.description || null,
      supplier: parsed.data.supplier || null,
      purchase_price_minor: purchasePriceMinor,
      selling_price_minor: sellingPriceMinor,
      gst_enabled: parsed.data.gstEnabled ?? false,
      gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
      low_stock_threshold: parsed.data.lowStockThreshold ?? 5,
      expiry_date: parsed.data.expiryDate || null,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.productId);

  if (error) {
    return { error: `Couldn't update this product: ${error.message}` };
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}

export async function setProductStatus(formData: FormData): Promise<void> {
  const productId = z.string().uuid().parse(formData.get("productId"));
  const status = z.enum(["active", "inactive"]).parse(formData.get("status"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") throw new Error("Only an owner can manage inventory products.");

  const supabase = await createClient();
  const { error } = await supabase
    .from("inventory_products")
    .update({ status })
    .eq("organization_id", ctx.organization.id)
    .eq("id", productId);

  if (error) throw new Error(`Couldn't update this product: ${error.message}`);

  revalidatePath("/dashboard/inventory");
  revalidatePath(`/dashboard/inventory/${productId}`);
}

const purchaseSchema = z.object({
  productId: z.string().uuid(),
  quantity: quantityField("Enter a quantity."),
  unitCostRupees: moneyInputField("Enter a unit cost."),
  gstPercent: gstPercentField().nullish(),
  supplier: lineField(120).optional(),
  purchaseDate: z.string().nullish(),
  reference: lineField(120).optional(),
  notes: lineField(500).optional(),
});

export type PurchaseFormState = { error: string | null };

export async function recordPurchase(
  _prev: PurchaseFormState,
  formData: FormData,
): Promise<PurchaseFormState> {
  const parsed = purchaseSchema.safeParse({
    productId: formData.get("productId"),
    quantity: formData.get("quantity"),
    unitCostRupees: formData.get("unitCostRupees"),
    gstPercent: formData.get("gstPercent") || null,
    supplier: formData.get("supplier") || undefined,
    purchaseDate: formData.get("purchaseDate") || null,
    reference: formData.get("reference") || undefined,
    notes: formData.get("notes") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const unitCostMinor = parseMoney(parsed.data.unitCostRupees);
  if (unitCostMinor === null) return { error: AMOUNT_OUT_OF_RANGE };

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  if (ctx.role !== "owner") return { error: "Only an owner can record a purchase." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_inventory_purchase", {
    p_organization_id: ctx.organization.id,
    p_branch_id: ctx.currentBranch.id,
    p_product_id: parsed.data.productId,
    p_quantity: parsed.data.quantity,
    p_unit_cost_minor: unitCostMinor,
    p_gst_percent: parsed.data.gstPercent ?? null,
    p_supplier: parsed.data.supplier || null,
    p_purchase_date: parsed.data.purchaseDate || null,
    p_reference: parsed.data.reference || null,
    p_notes: parsed.data.notes || null,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Purchases aren't available on this deployment yet — the schema migration hasn't run." };
    }
    return { error: error.message };
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}

const saleSchema = z.object({
  productId: z.string().uuid(),
  memberId: z.string().uuid().nullish(),
  quantity: quantityField("Enter a quantity."),
  unitPriceRupees: moneyInputField("Enter a selling price."),
  discountRupees: moneyInputField("Enter a discount.").nullish(),
  gstPercent: gstPercentField().nullish(),
  paymentMethod: z.enum(["cash", "upi", "card", "bank_transfer", "cheque"]),
  saleDate: z.string().nullish(),
  notes: lineField(500).optional(),
});

export type SaleFormState = { error: string | null };

/** Owner or staff, matching payments_insert's own rule — recorded through
 * record_inventory_sale, which refuses to oversell and snapshots COGS at
 * the moment of sale. */
export async function recordSale(_prev: SaleFormState, formData: FormData): Promise<SaleFormState> {
  const parsed = saleSchema.safeParse({
    productId: formData.get("productId"),
    memberId: formData.get("memberId") || null,
    quantity: formData.get("quantity"),
    unitPriceRupees: formData.get("unitPriceRupees"),
    discountRupees: formData.get("discountRupees") || null,
    gstPercent: formData.get("gstPercent") || null,
    paymentMethod: formData.get("paymentMethod"),
    saleDate: formData.get("saleDate") || null,
    notes: formData.get("notes") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const unitPriceMinor = parseMoney(parsed.data.unitPriceRupees);
  if (unitPriceMinor === null) return { error: AMOUNT_OUT_OF_RANGE };
  let discountMinor = 0;
  if (parsed.data.discountRupees) {
    const parsedDiscount = parseMoney(parsed.data.discountRupees);
    if (parsedDiscount === null) return { error: "That doesn't look like a valid discount." };
    discountMinor = parsedDiscount;
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  if (ctx.role !== "owner" && ctx.role !== "staff") {
    return { error: "Only an owner or staff member can record a sale." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_inventory_sale", {
    p_organization_id: ctx.organization.id,
    p_branch_id: ctx.currentBranch.id,
    p_product_id: parsed.data.productId,
    p_member_id: parsed.data.memberId ?? null,
    p_quantity: parsed.data.quantity,
    p_unit_price_minor: unitPriceMinor,
    p_discount_minor: discountMinor,
    p_gst_percent: parsed.data.gstPercent ?? null,
    p_payment_method: parsed.data.paymentMethod,
    p_sale_date: parsed.data.saleDate || null,
    p_notes: parsed.data.notes || null,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Sales aren't available on this deployment yet — the schema migration hasn't run." };
    }
    // errcode 23514 from the RPC's own "only N left in stock" check.
    return { error: error.message };
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}

const adjustmentSchema = z.object({
  productId: z.string().uuid(),
  transactionType: z.enum(["adjustment", "damaged", "expired", "return"]),
  quantityChange: z.coerce.number().int().refine((n) => n !== 0, "Enter a non-zero quantity."),
  reason: lineField(500).min(1, "A reason is required for a stock adjustment."),
});

export type AdjustmentFormState = { error: string | null };

/** Owner-only. Manual stock correction with a mandatory reason — never a
 * silent edit to current_stock. */
export async function recordAdjustment(
  _prev: AdjustmentFormState,
  formData: FormData,
): Promise<AdjustmentFormState> {
  const parsed = adjustmentSchema.safeParse({
    productId: formData.get("productId"),
    transactionType: formData.get("transactionType"),
    quantityChange: formData.get("quantityChange"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  if (ctx.role !== "owner") return { error: "Only an owner can adjust stock." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_inventory_adjustment", {
    p_organization_id: ctx.organization.id,
    p_branch_id: ctx.currentBranch.id,
    p_product_id: parsed.data.productId,
    p_transaction_type: parsed.data.transactionType,
    p_quantity_change: parsed.data.quantityChange,
    p_reason: parsed.data.reason,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Stock adjustments aren't available on this deployment yet — the schema migration hasn't run." };
    }
    return { error: error.message };
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}
