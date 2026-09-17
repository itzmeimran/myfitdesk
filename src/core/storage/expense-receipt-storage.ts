import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2Client, resolveStorageProvider } from "./r2-client";

/**
 * An expense's optional bill/receipt attachment. On the same dual-provider
 * switch every other storage module in this app shares
 * (`resolveStorageProvider()`, r2-client.ts) — R2 by default whenever it's
 * configured, the private Supabase Storage bucket (`expense-receipts`,
 * migration `expenses_receipt_and_salary_payee`) as the fallback. Not the
 * `member-avatars` bucket the ID card reuses: a receipt isn't a
 * member-facing image, it's a financial document — both providers keep it
 * private, every read goes through a short-lived signed URL, resolved fresh
 * on every render (never cached), the same "never persist a stale signed
 * URL" rule the R2 avatar/product-image providers follow.
 */
const EXPENSE_RECEIPTS_BUCKET = "expense-receipts";
const SIGNED_URL_TTL_SECONDS = 600;

/** `{organization_id}/expenses/{expense_id}.{ext}` — deterministic, so a
 * replace is an atomic overwrite when the kind (image vs PDF) doesn't
 * change, and `replaceExpenseReceipt` explicitly deletes the old object
 * when the extension (and therefore the key) does change. */
export function expenseReceiptKey(organizationId: string, expenseId: string, ext: "webp" | "pdf"): string {
  return `${organizationId}/expenses/${expenseId}.${ext}`;
}

export async function uploadExpenseReceipt(
  supabase: SupabaseClient<Database>,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ error: string | null }> {
  if (resolveStorageProvider() === "r2") {
    try {
      const { client, bucket } = r2Client();
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
      );
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Couldn't upload this receipt." };
    }
  }
  const { error } = await supabase.storage
    .from(EXPENSE_RECEIPTS_BUCKET)
    .upload(key, buffer, { contentType, upsert: true });
  return { error: error ? error.message : null };
}

/** Best-effort delete — same convention as every other storage module in
 * this app: an orphaned object is a log line, never a user-facing error. */
export async function deleteExpenseReceiptObject(supabase: SupabaseClient<Database>, key: string): Promise<void> {
  if (resolveStorageProvider() === "r2") {
    try {
      const { client, bucket } = r2Client();
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (err) {
      console.error(
        `expense-receipt-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return;
  }
  const { error } = await supabase.storage.from(EXPENSE_RECEIPTS_BUCKET).remove([key]);
  if (error) {
    console.error(`expense-receipt-storage: couldn't remove ${key}: ${error.message}`);
  }
}

/** Resolves a stored key into a signed URL for viewing/downloading. `null`
 * input returns `null` — most expenses have no receipt at all. */
export async function getExpenseReceiptUrl(
  supabase: SupabaseClient<Database>,
  key: string | null | undefined,
): Promise<string | null> {
  if (!key) return null;
  if (resolveStorageProvider() === "r2") {
    try {
      const { client, bucket } = r2Client();
      return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: SIGNED_URL_TTL_SECONDS,
      });
    } catch (err) {
      console.error(
        `expense-receipt-storage: couldn't sign ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }
  const { data, error } = await supabase.storage
    .from(EXPENSE_RECEIPTS_BUCKET)
    .createSignedUrl(key, SIGNED_URL_TTL_SECONDS);
  if (error) {
    console.error(`expense-receipt-storage: couldn't sign ${key}: ${error.message}`);
    return null;
  }
  return data.signedUrl;
}

/** id → signed URL for every expense that has a receipt on file. */
export async function getExpenseReceiptUrls(
  supabase: SupabaseClient<Database>,
  expenses: { id: string; receipt_path: string | null }[],
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    expenses
      .filter((e) => e.receipt_path)
      .map(async (e) => [e.id, await getExpenseReceiptUrl(supabase, e.receipt_path)] as const),
  );
  const out: Record<string, string> = {};
  for (const [id, url] of entries) if (url) out[id] = url;
  return out;
}
