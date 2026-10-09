"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendAutoInvoice } from "@/features/whatsapp/auto-notifications";
import { randomUUID } from "node:crypto";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import { toE164 } from "@/core/phone/normalize";
import { isMissingFunctionError } from "@/core/db/missing-table";
import {
  compressProductImage,
  deleteProductImage,
  isProductImageStorageConfigured,
  productImageKey,
  uploadProductImage,
  getProductImageUrls,
} from "@/core/storage/product-image-storage";
import {
  HEIC_UNSUPPORTED,
  MAX_PRODUCT_IMAGE_UPLOAD_BYTES,
  PRODUCT_IMAGE_MAX_SIZE_LABEL,
} from "@/core/storage/product-image-limits";
import { processReceiptFile } from "@/core/storage/process-receipt-file";
import {
  getExpenseReceiptUrls,
  inventoryPurchaseReceiptKey,
  uploadExpenseReceipt,
} from "@/core/storage/expense-receipt-storage";
import { PRODUCT_CATEGORY_KEYS } from "./categories";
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

const optionalIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.")
  .nullish();

/** The picked image, compressed and validated — or null when none was
 * chosen. An empty <input type="file"> still submits a zero-byte File, which
 * is "no image", not an error. Runs BEFORE anything is written, so a bad
 * file never leaves a half-created product behind. */
async function readProductImage(formData: FormData): Promise<{ buffer: Buffer | null; error: string | null }> {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) return { buffer: null, error: null };
  // The picker converts HEIC to JPEG in the browser when it can; one that
  // still arrives as HEIC can't be decoded here (Sharp's prebuilt libheif
  // reads AVIF only), so say what to do instead of "not a valid image".
  // Checked before the MIME test: Chrome on Windows sends "" for .heic.
  if (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    return { buffer: null, error: HEIC_UNSUPPORTED };
  }
  if (!file.type.startsWith("image/")) return { buffer: null, error: "Choose an image file." };
  if (file.size > MAX_PRODUCT_IMAGE_UPLOAD_BYTES) {
    return { buffer: null, error: `Image size must be less than ${PRODUCT_IMAGE_MAX_SIZE_LABEL}.` };
  }
  if (!isProductImageStorageConfigured()) {
    return { buffer: null, error: "Image storage isn't configured for this deployment — save without an image." };
  }
  try {
    return { buffer: await compressProductImage(Buffer.from(await file.arrayBuffer())), error: null };
  } catch (err) {
    return { buffer: null, error: err instanceof Error ? err.message : "Couldn't process this image." };
  }
}

/** Uploads to the product's deterministic R2 key (an overwrite on replace),
 * then records the key. If recording fails the object is removed again so
 * nothing in the bucket is left unreferenced. */
async function storeProductImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  productId: string,
  buffer: Buffer,
): Promise<string | null> {
  const key = productImageKey(organizationId, productId);
  const { error: uploadError } = await uploadProductImage(key, buffer);
  if (uploadError) return uploadError;
  const { error } = await supabase
    .from("inventory_products")
    .update({ image_path: key })
    .eq("organization_id", organizationId)
    .eq("id", productId);
  if (error) {
    await deleteProductImage(key);
    return error.message;
  }
  return null;
}

async function productContext(productId: string) {
  const initial = await getSessionContext();
  const supabase = await createClient();
  const { data, error } = await supabase.from("inventory_products").select("branch_id")
    .eq("organization_id", initial.organization.id).eq("id", productId).is("deleted_at", null).maybeSingle();
  if (error || !data) throw new Error("This product is unavailable in your workspace.");
  const ctx = await getSessionContext(data.branch_id);
  if (ctx.currentBranch?.id !== data.branch_id) throw new Error("This product's branch is not available for new transactions.");
  return ctx;
}

const productFieldsSchema = z.object({
  name: labelField("Name this product."),
  category: z.enum(PRODUCT_CATEGORY_KEYS, { message: "Choose a category." }),
  sku: lineField(60).optional(),
  description: lineField(500).optional(),
  supplier: lineField(120).optional(),
  purchasePriceRupees: moneyInputField("Enter a purchase price."),
  sellingPriceRupees: moneyInputField("Enter a selling price."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
  lowStockThreshold: z.coerce.number().int().min(0).max(100_000).optional(),
  expiryDate: optionalIsoDate,
});

export type ProductFormState = { error: string | null; warning?: string; productId?: string };

/** Resolves display URLs from server-owned product rows. The mobile client
 * supplies ids only; object keys stay private and every row remains scoped by
 * the authenticated organization and current branch. */
export async function resolveProductImageUrls(productIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(productIds)].slice(0, 200);
  if (ids.length === 0 || ids.some((id) => !z.string().uuid().safeParse(id).success)) return {};

  const ctx = await getSessionContext();
  if (!ctx.currentBranch || (ctx.role !== "owner" && ctx.role !== "staff")) return {};
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_products")
    .select("id, image_path")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .in("id", ids);
  if (error) throw new Error(`Couldn't load product images: ${error.message}`);
  return getProductImageUrls(data ?? []);
}

/** Resolves signed receipt URLs for inventory purchases. The mobile client
 * supplies purchase ids only; receipt keys stay server-side and every row is
 * scoped to the authenticated organization and current branch. */
export async function resolveInventoryReceiptUrls(purchaseIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(purchaseIds)].slice(0, 200);
  if (ids.length === 0 || ids.some((id) => !z.string().uuid().safeParse(id).success)) return {};

  const ctx = await getSessionContext();
  if (!ctx.currentBranch || (ctx.role !== "owner" && ctx.role !== "staff")) return {};
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_purchases")
    .select("id, receipt_path")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .in("id", ids);
  if (error) throw new Error(`Couldn't load purchase receipts: ${error.message}`);
  return getExpenseReceiptUrls(supabase, ctx.organization.id, data ?? []);
}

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
    category: formData.get("category"),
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

  const image = await readProductImage(formData);
  if (image.error) return { error: image.error };

  const openingStockRaw = formData.get("openingStock");
  const openingStock = openingStockRaw ? Number(openingStockRaw) : 0;
  if (!Number.isFinite(openingStock) || openingStock < 0 || openingStock > 100_000 || !Number.isInteger(openingStock)) {
    return { error: "Opening stock must be a whole number." };
  }
  const openingReceivedDate = String(formData.get("openingReceivedDate") || "") || null;
  const openingNotes = String(formData.get("openingNotes") || "").trim() || null;
  if (openingReceivedDate && !/^\d{4}-\d{2}-\d{2}$/.test(openingReceivedDate)) {
    return { error: "Enter a valid received date." };
  }
  if (openingReceivedDate && parsed.data.expiryDate && parsed.data.expiryDate < openingReceivedDate) {
    return { error: "Expiry date cannot be before the received date." };
  }

  const ctx = await getSessionContext(String(formData.get("branchId") || "") || undefined);
  if (formData.get("branchId") && ctx.currentBranch?.id !== formData.get("branchId")) return { error: "Choose an accessible active branch." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "This organization has no branch to attach a product to yet." };
  if (ctx.role !== "owner") return { error: "Only an owner can manage inventory products." };

  const supabase = await createClient();
  const { data: productId, error } = await supabase.rpc("create_inventory_product", {
    p_organization_id: ctx.organization.id,
    p_branch_id: ctx.currentBranch.id,
    p_idempotency_key: String(formData.get("idempotencyKey") || randomUUID()),
    p_values: {
      name: parsed.data.name, category: parsed.data.category, sku: parsed.data.sku || null,
      description: parsed.data.description || null, supplier: parsed.data.supplier || null,
      purchase_price_minor: purchasePriceMinor, selling_price_minor: sellingPriceMinor,
      gst_enabled: parsed.data.gstEnabled ?? false,
      gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
      low_stock_threshold: parsed.data.lowStockThreshold ?? 5, expiry_date: parsed.data.expiryDate || null,
      opening_stock: openingStock, opening_date: openingReceivedDate,
      opening_notes: openingNotes,
    },
  });
  if (error || !productId) return { error: isMissingFunctionError(error)
    ? "Inventory needs its latest update before products can be added."
    : (error?.message ?? "Couldn't create this product.") };
  const warnings: string[] = [];
  if (image.buffer) {
    const imageError = await storeProductImage(supabase, ctx.organization.id, productId, image.buffer);
    if (imageError) warnings.push(`the image couldn't be saved (${imageError}) — add it from Edit`);
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  return { error: null, productId, ...(warnings.length ? { warning: `Product saved. ${warnings.join("; ")}.` } : {}) };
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
    category: formData.get("category"),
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

  const image = await readProductImage(formData);
  if (image.error) return { error: image.error };
  const removeImage = !image.buffer && formData.get("removeImage") === "on";

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can manage inventory products." };

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("inventory_products")
    .update({
      name: parsed.data.name,
      category: parsed.data.category,
      sku: parsed.data.sku || null,
      description: parsed.data.description || null,
      supplier: parsed.data.supplier || null,
      purchase_price_minor: purchasePriceMinor,
      selling_price_minor: sellingPriceMinor,
      gst_enabled: parsed.data.gstEnabled ?? false,
      gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
      low_stock_threshold: parsed.data.lowStockThreshold ?? 5,
      expiry_date: parsed.data.expiryDate || null,
      ...(removeImage ? { image_path: null } : {}),
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.productId)
    .is("deleted_at", null)
    .select("id");

  if (error) {
    return { error: `Couldn't update this product: ${error.message}` };
  }
  if (!updated || updated.length === 0) {
    return { error: "This product no longer exists." };
  }

  if (removeImage) {
    // DB first, then the object: a failed delete leaves an unreferenced file,
    // never a product pointing at a missing one.
    await deleteProductImage(productImageKey(ctx.organization.id, parsed.data.productId));
  } else if (image.buffer) {
    const imageError = await storeProductImage(supabase, ctx.organization.id, parsed.data.productId, image.buffer);
    if (imageError) {
      revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
      return { error: `Changes saved, but the image couldn't be uploaded: ${imageError}` };
    }
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}

export type ReturnFormState = { error: string | null };

export async function recordReturn(_prev: ReturnFormState, formData: FormData): Promise<ReturnFormState> {
  const parsed = z.object({
    saleId: z.string().uuid(), quantity: quantityField("Enter the quantity being returned."),
    restock: z.boolean(), reason: lineField(500).refine((value) => value.trim().length > 0, "Enter a reason."),
    method: z.enum(["cash", "upi", "card", "bank_transfer", "cheque"]),
    key: z.string().trim().min(1).max(200),
  }).safeParse({ saleId: formData.get("saleId"), quantity: formData.get("quantity"),
    restock: formData.get("restock") === "on", reason: formData.get("reason"),
    method: formData.get("paymentMethod"), key: formData.get("idempotencyKey") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the return details." };
  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can record a return or refund." };
  const supabase = await createClient();
  const { data: sale, error: saleError } = await supabase.from("inventory_sales").select("product_id,member_id")
    .eq("organization_id", ctx.organization.id).eq("id", parsed.data.saleId).maybeSingle();
  if (saleError || !sale) return { error: "Sale not found in your workspace." };
  const { error } = await supabase.rpc("record_inventory_return", {
    p_organization_id: ctx.organization.id, p_sale_id: parsed.data.saleId,
    p_quantity: parsed.data.quantity, p_restock: parsed.data.restock,
    p_payment_method: parsed.data.method, p_reason: parsed.data.reason, p_idempotency_key: parsed.data.key,
  });
  if (error) return { error: isMissingFunctionError(error) ? "Returns need the latest inventory update." : error.message };
  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${sale.product_id}`);
  revalidatePath("/dashboard/reports");
  if (sale.member_id) revalidatePath(`/dashboard/members/${sale.member_id}`);
  return { error: null };
}

export async function attachPurchaseReceipt(_prev: ReturnFormState, formData: FormData): Promise<ReturnFormState> {
  const purchaseId = z.string().uuid().safeParse(formData.get("purchaseId"));
  if (!purchaseId.success) return { error: "Choose a purchase." };
  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can add a purchase bill." };
  const supabase = await createClient();
  const { data: purchase, error } = await supabase.from("inventory_purchases").select("product_id,receipt_path")
    .eq("organization_id", ctx.organization.id).eq("id", purchaseId.data).maybeSingle();
  if (error || !purchase) return { error: "Purchase not found in your workspace." };
  if (purchase.receipt_path) return { error: "This purchase already has a bill attached." };
  const file = formData.get("receipt");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a bill or receipt." };
  const processed = await processReceiptFile(file);
  if (!processed) return { error: "Choose a bill or receipt." };
  if ("error" in processed) return { error: processed.error };
  const key = inventoryPurchaseReceiptKey(ctx.organization.id, purchaseId.data, processed.ext);
  const { error: uploadError } = await uploadExpenseReceipt(supabase, key, processed.buffer, processed.contentType);
  if (uploadError) return { error: "Couldn't upload this bill. Your purchase is already saved; try the attachment again." };
  const { error: linkError } = await supabase.rpc("attach_inventory_receipt", {
    p_organization_id: ctx.organization.id, p_purchase_id: purchaseId.data, p_receipt_path: key,
  });
  if (linkError) return { error: "Couldn't attach this bill. Your purchase is already saved; try again." };
  revalidatePath(`/dashboard/inventory/${purchase.product_id}`);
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
    .eq("id", productId)
    .is("deleted_at", null);

  if (error) throw new Error(`Couldn't update this product: ${error.message}`);

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${productId}`);
}

export type DeleteProductState = { error: string | null };

/** Owner-only deletion of an unused zero-stock catalogue entry: the
 * product disappears from every list, any remaining stock is written off
 * through a real ledger row, and its purchase/sale/stock history stays for
 * the reports. The R2 image is removed once the database has committed —
 * after that nothing references it. */
export async function deleteProduct(productId: string): Promise<DeleteProductState> {
  const parsedId = z.string().uuid().safeParse(productId);
  if (!parsedId.success) return { error: "Couldn't delete this product." };

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can delete a product." };

  const supabase = await createClient();
  const { data: imagePath, error } = await supabase.rpc("delete_inventory_product", {
    p_organization_id: ctx.organization.id,
    p_product_id: parsedId.data,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Deleting products isn't available on this deployment yet — the schema migration hasn't run." };
    }
    return { error: error.message };
  }

  if (imagePath) await deleteProductImage(imagePath);

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${parsedId.data}`);
  return { error: null };
}

const purchaseSchema = z.object({
  productId: z.string().uuid(),
  quantity: quantityField("Enter a quantity."),
  unitCostRupees: moneyInputField("Enter a unit cost."),
  gstPercent: gstPercentField().nullish(),
  supplier: lineField(120).optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid purchase date."),
  expiryDate: optionalIsoDate,
  reference: lineField(120).optional(),
  notes: lineField(500).optional(),
  paymentMethod: z.enum(["cash", "upi", "card", "bank_transfer", "cheque"]).nullish(),
  recordExpense: z.boolean(),
  idempotencyKey: z.string().trim().min(1).max(200),
});

export type PurchaseFormState = { error: string | null; warning?: string; purchaseId?: string };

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
    expiryDate: formData.get("expiryDate") || null,
    reference: formData.get("reference") || undefined,
    notes: formData.get("notes") || undefined,
    paymentMethod: formData.get("paymentMethod") || null,
    recordExpense: formData.get("recordExpense") === "on",
    idempotencyKey: formData.get("idempotencyKey"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const unitCostMinor = parseMoney(parsed.data.unitCostRupees);
  if (unitCostMinor === null) return { error: AMOUNT_OUT_OF_RANGE };
  if (parsed.data.purchaseDate && parsed.data.expiryDate && parsed.data.expiryDate < parsed.data.purchaseDate) {
    return { error: "Expiry date cannot be before the purchase date." };
  }

  const receipt = formData.get("receipt");
  const processedReceipt = receipt instanceof File ? await processReceiptFile(receipt) : null;
  if (processedReceipt && "error" in processedReceipt) return { error: processedReceipt.error };

  let ctx;
  try { ctx = await productContext(parsed.data.productId); } catch (error) { return { error: error instanceof Error ? error.message : "Product unavailable." }; }
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  if (ctx.role !== "owner") return { error: "Only an owner can record a purchase." };

  const supabase = await createClient();
  const rpcArgs = {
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
    p_expiry_date: parsed.data.expiryDate || null,
    p_record_expense: parsed.data.recordExpense,
    p_payment_method: parsed.data.paymentMethod ?? null,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_receipt_path: null as string | null,
  };
  const { data: purchaseId, error } = await supabase.rpc("record_inventory_purchase", rpcArgs);

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Purchases aren't available on this deployment yet — the schema migration hasn't run." };
    }
    return { error: error.message };
  }

  if (processedReceipt && purchaseId) {
    const key = inventoryPurchaseReceiptKey(ctx.organization.id, purchaseId, processedReceipt.ext);
    const { error: uploadError } = await uploadExpenseReceipt(
      supabase,
      key,
      processedReceipt.buffer,
      processedReceipt.contentType,
    );
    if (uploadError) {
      revalidatePath("/dashboard/inventory");
      revalidatePath("/dashboard/reports");
      revalidatePath("/dashboard/financial-reports");
      revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
      return { error: null, purchaseId, warning: "Stock was received. Add the bill again from purchase history." };
    }
    const { error: linkError } = await supabase.rpc("record_inventory_purchase", {
      ...rpcArgs,
      p_receipt_path: key,
    });
    if (linkError) {
      revalidatePath("/dashboard/inventory");
      revalidatePath("/dashboard/reports");
      revalidatePath("/dashboard/financial-reports");
      revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
      return { error: null, purchaseId, warning: "Stock was received. Add the bill again from purchase history." };
    }
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}

const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "cheque"] as const;
const MAX_CART_LINES = 50;

/** One cart line as the browser sends it: strings, exactly as typed, so the
 * server applies the same parsing and the same bounds as every other money
 * field in the app rather than trusting a number the client computed. */
const cartLineSchema = z.object({
  productId: z.string().uuid(),
  quantity: quantityField("Enter a quantity."),
  unitPriceRupees: moneyInputField("Enter a selling price."),
  discountMode: z.enum(["amount", "percent"]).default("amount"),
  discountValue: moneyInputField("Enter a discount.").nullish(),
  gstPercent: gstPercentField().nullish(),
});

const invoiceSchema = z.object({
  memberId: z.string().uuid().nullish(),
  customerName: lineField(120).optional(),
  customerPhone: z.string().trim().max(20).nullish(),
  paymentMethod: z.enum(PAYMENT_METHODS),
  saleDate: optionalIsoDate,
  notes: lineField(500).optional(),
  idempotencyKey: z.string().trim().min(1).max(150),
  lines: z.array(cartLineSchema).min(1, "Add at least one product to the sale.").max(MAX_CART_LINES, `A sale can have at most ${MAX_CART_LINES} products.`),
});

/** `invoiceId` is the document the sale produced — what the screen opens next.
 * It is null only on a deployment that has not applied migration 0110, where a
 * one-product sale still goes through the original path. */
export type SaleFormState = { error: string | null; invoiceId?: string | null };

type CartLine = z.infer<typeof cartLineSchema>;
type PricedLine = { productId: string; quantity: number; unitPriceMinor: number; discountMinor: number; gstPercent: number | null };

/** Turns what was typed into minor units, with the discount rules the
 * database enforces — checked here too because record_inventory_sale only
 * clamps a too-large discount, it does not refuse it. */
function priceLine(line: CartLine): { line: PricedLine } | { error: string } {
  const unitPriceMinor = parseMoney(line.unitPriceRupees);
  if (unitPriceMinor === null) return { error: AMOUNT_OUT_OF_RANGE };
  const grossMinor = line.quantity * unitPriceMinor;
  let discountMinor = 0;
  if (line.discountValue) {
    if (line.discountMode === "percent") {
      const percent = Number(line.discountValue);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { error: "Discount percentage must be between 0 and 100." };
      }
      discountMinor = Math.round((grossMinor * percent) / 100);
    } else {
      const parsedDiscount = parseMoney(line.discountValue);
      if (parsedDiscount === null) return { error: "That doesn't look like a valid discount." };
      discountMinor = parsedDiscount;
    }
  }
  if (discountMinor > grossMinor) return { error: "Discount can't be more than the subtotal." };
  return { line: { productId: line.productId, quantity: line.quantity, unitPriceMinor, discountMinor, gstPercent: line.gstPercent ?? null } };
}

type InvoiceInput = {
  memberId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  paymentMethod: (typeof PAYMENT_METHODS)[number];
  saleDate: string | null;
  notes: string | null;
  idempotencyKey: string;
  lines: PricedLine[];
};

/** The one write path for a sale. Owner or staff, matching payments_insert's
 * own rule — recorded through record_inventory_invoice, which writes the
 * invoice and every line in one transaction, refuses to oversell and
 * snapshots cost at the moment of sale. */
async function saveInvoice(input: InvoiceInput): Promise<SaleFormState> {
  let ctx;
  try { ctx = await productContext(input.lines[0]!.productId); } catch (error) { return { error: error instanceof Error ? error.message : "Product unavailable." }; }
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  if (ctx.role !== "owner" && ctx.role !== "staff") {
    return { error: "Only an owner or staff member can record a sale." };
  }

  const supabase = await createClient();
  const saleDate = input.saleDate || todayIsoInTimeZone("Asia/Kolkata");
  const { data, error } = await supabase.rpc("record_inventory_invoice", {
    p_organization_id: ctx.organization.id,
    p_branch_id: ctx.currentBranch.id,
    p_member_id: input.memberId,
    p_customer_name: input.customerName,
    p_customer_phone: input.customerPhone,
    p_payment_method: input.paymentMethod,
    p_sale_date: saleDate,
    p_notes: input.notes,
    p_lines: input.lines.map((line) => ({
      product_id: line.productId,
      quantity: line.quantity,
      unit_price_minor: line.unitPriceMinor,
      discount_minor: line.discountMinor,
      gst_percent: line.gstPercent,
    })),
    p_idempotency_key: input.idempotencyKey,
  });

  let invoiceId: string | null = data ?? null;
  if (error) {
    if (!isMissingFunctionError(error)) return { error: error.message };
    // A deployment awaiting migration 0110: a one-product sale still works
    // through the original function (it just has no invoice); more than one
    // product cannot be recorded atomically without the new one.
    const [only] = input.lines;
    if (input.lines.length !== 1 || !only) {
      return { error: "Selling more than one product at a time isn't available on this deployment yet — the schema migration hasn't run." };
    }
    const legacy = await supabase.rpc("record_inventory_sale", {
      p_organization_id: ctx.organization.id,
      p_branch_id: ctx.currentBranch.id,
      p_product_id: only.productId,
      p_member_id: input.memberId,
      p_quantity: only.quantity,
      p_unit_price_minor: only.unitPriceMinor,
      p_discount_minor: only.discountMinor,
      p_gst_percent: only.gstPercent,
      p_payment_method: input.paymentMethod,
      p_sale_date: saleDate,
      p_notes: input.notes,
      p_idempotency_key: input.idempotencyKey,
    });
    if (legacy.error) {
      if (isMissingFunctionError(legacy.error)) {
        return { error: "Sales aren't available on this deployment yet — the schema migration hasn't run." };
      }
      // errcode 23514 from the RPC's own "only N left in stock" check.
      return { error: legacy.error.message };
    }
    invoiceId = null;
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  for (const productId of new Set(input.lines.map((line) => line.productId))) {
    revalidatePath(`/dashboard/inventory/${productId}`);
  }
  // The sale is committed; whether the customer is also sent the invoice on
  // WhatsApp is a delivery question that must never touch it. sendAutoInvoice
  // never throws and decides for itself (switch off, no phone, no credits…).
  if (invoiceId) {
    const gymName = ctx.organization.name;
    const organizationId = ctx.organization.id;
    after(() => sendAutoInvoice(supabase, { organizationId, gymName, invoiceId }));
  }
  return { error: null, invoiceId };
}

function priceLines(lines: CartLine[]): { lines: PricedLine[] } | { error: string } {
  const priced: PricedLine[] = [];
  for (const line of lines) {
    const result = priceLine(line);
    if ("error" in result) return { error: result.error };
    priced.push(result.line);
  }
  return { lines: priced };
}

/** The cart: one customer, one payment, any number of products. `lines` is a
 * JSON array in a single form field. */
export async function recordInvoiceSale(_prev: SaleFormState, formData: FormData): Promise<SaleFormState> {
  let rawLines: unknown = null;
  try { rawLines = JSON.parse(String(formData.get("lines") ?? "null")); } catch { rawLines = null; }
  const parsed = invoiceSchema.safeParse({
    memberId: formData.get("memberId") || null,
    customerName: formData.get("customerName") || undefined,
    customerPhone: formData.get("customerPhone") || null,
    paymentMethod: formData.get("paymentMethod"),
    saleDate: formData.get("saleDate") || null,
    notes: formData.get("notes") || undefined,
    idempotencyKey: formData.get("idempotencyKey"),
    lines: rawLines,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };

  let customerPhone: string | null = null;
  if (parsed.data.customerPhone && !parsed.data.memberId) {
    customerPhone = toE164(parsed.data.customerPhone);
    if (!customerPhone) return { error: "That doesn't look like a valid mobile number." };
  }
  const priced = priceLines(parsed.data.lines);
  if ("error" in priced) return { error: priced.error };

  return saveInvoice({
    memberId: parsed.data.memberId ?? null,
    customerName: parsed.data.memberId ? null : parsed.data.customerName ?? null,
    customerPhone,
    paymentMethod: parsed.data.paymentMethod,
    saleDate: parsed.data.saleDate ?? null,
    notes: parsed.data.notes || null,
    idempotencyKey: parsed.data.idempotencyKey,
    lines: priced.lines,
  });
}

const saleSchema = z.object({
  productId: z.string().uuid(),
  memberId: z.string().uuid().nullish(),
  quantity: quantityField("Enter a quantity."),
  unitPriceRupees: moneyInputField("Enter a selling price."),
  discountMode: z.enum(["amount", "percent"]),
  discountValue: moneyInputField("Enter a discount.").nullish(),
  gstPercent: gstPercentField().nullish(),
  paymentMethod: z.enum(PAYMENT_METHODS),
  saleDate: optionalIsoDate,
  notes: lineField(500).optional(),
  idempotencyKey: z.string().trim().min(1).max(150),
});

/** A single-product sale, kept for the Android app's `inventory.recordSale`
 * (and any older client). It is the cart with one line, so it produces an
 * invoice like every other sale. */
export async function recordSale(_prev: SaleFormState, formData: FormData): Promise<SaleFormState> {
  const parsed = saleSchema.safeParse({
    productId: formData.get("productId"),
    memberId: formData.get("memberId") || null,
    quantity: formData.get("quantity"),
    unitPriceRupees: formData.get("unitPriceRupees"),
    discountMode: formData.get("discountMode") || "amount",
    discountValue: formData.get("discountValue") || null,
    gstPercent: formData.get("gstPercent") || null,
    paymentMethod: formData.get("paymentMethod"),
    saleDate: formData.get("saleDate") || null,
    notes: formData.get("notes") || undefined,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };

  const priced = priceLines([{
    productId: parsed.data.productId,
    quantity: parsed.data.quantity,
    unitPriceRupees: parsed.data.unitPriceRupees,
    discountMode: parsed.data.discountMode,
    discountValue: parsed.data.discountValue,
    gstPercent: parsed.data.gstPercent,
  }]);
  if ("error" in priced) return { error: priced.error };

  return saveInvoice({
    memberId: parsed.data.memberId ?? null,
    customerName: null,
    customerPhone: null,
    paymentMethod: parsed.data.paymentMethod,
    saleDate: parsed.data.saleDate ?? null,
    notes: parsed.data.notes || null,
    idempotencyKey: parsed.data.idempotencyKey,
    lines: priced.lines,
  });
}

const adjustmentSchema = z.object({
  productId: z.string().uuid(),
  transactionType: z.enum(["adjustment", "damaged", "expired"]),
  batchId: z.string().uuid().nullish(),
  quantity: z.coerce.number().int().min(1).max(100_000).nullish(),
  actualStock: z.coerce.number().int().min(0).max(100_000).nullish(),
  reason: lineField(500).optional(),
  notes: lineField(500).optional(),
  idempotencyKey: z.string().trim().min(1).max(200),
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
    batchId: formData.get("batchId") || null,
    quantity: formData.get("quantity") || null,
    actualStock: formData.get("actualStock") || null,
    reason: formData.get("reason") || undefined,
    notes: formData.get("notes") || undefined,
    idempotencyKey: formData.get("idempotencyKey"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }
  if (parsed.data.transactionType === "adjustment" && parsed.data.actualStock === null) {
    return { error: "Enter the actual stock count." };
  }
  if (!parsed.data.reason) {
    return { error: "A reason is required for a stock correction." };
  }
  if (parsed.data.transactionType !== "adjustment" && parsed.data.quantity === null) {
    return { error: "Enter a quantity." };
  }

  let ctx;
  try { ctx = await productContext(parsed.data.productId); } catch (error) { return { error: error instanceof Error ? error.message : "Product unavailable." }; }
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
    p_quantity_change: parsed.data.quantity ?? 0,
    p_reason: [parsed.data.reason, parsed.data.notes].filter(Boolean).join(" · ").slice(0, 500),
    p_batch_id: parsed.data.batchId ?? null,
    p_actual_stock: parsed.data.actualStock ?? null,
    p_idempotency_key: parsed.data.idempotencyKey,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { error: "Stock adjustments aren't available on this deployment yet — the schema migration hasn't run." };
    }
    return { error: error.message };
  }

  revalidatePath("/dashboard/inventory");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/financial-reports");
  revalidatePath(`/dashboard/inventory/${parsed.data.productId}`);
  return { error: null };
}
