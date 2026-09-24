import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2Client, resolveStorageProvider, resolveR2RolloutMode, isR2TargetConfigured } from "./r2-client";
import {
  routedWrite,
  routedRemove,
  routedRead,
  uploadToR2Target,
  removeFromR2Target,
  existsInR2Target,
  signR2TargetGetUrl,
} from "./r2-router";
import {
  assertPrivateObjectKeyAccess,
  PRIVATE_SIGNED_URL_TTL_SECONDS,
} from "./r2-object-key";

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
 *
 * ---------------------------------------------------------------------
 * R2 storage migration (see CLAUDE.md's "R2 storage migration" note):
 * expense receipts are classified "private" — same target bucket as member
 * avatars/ID cards. In "legacy" rollout mode (the default, all of
 * production today), nothing here changes: once the Supabase-vs-R2 choice
 * below lands on R2, every write/read still goes through the legacy bucket
 * exactly as before this migration. "mirror"/"prefer-target" additionally
 * write to the new myfitdesk-private bucket (best-effort, logged on
 * failure); "prefer-target" reads prefer the new bucket once confirmed
 * present. "target" reads/writes ONLY the new private bucket. The
 * Supabase-vs-R2 switch is untouched: a deployment still on Supabase never
 * looks at the rollout mode at all.
 * ---------------------------------------------------------------------
 */
const EXPENSE_RECEIPTS_BUCKET = "expense-receipts";
/** `{organization_id}/expenses/{expense_id}.{ext}` — deterministic, so a
 * replace is an atomic overwrite when the kind (image vs PDF) doesn't
 * change, and `replaceExpenseReceipt` explicitly deletes the old object
 * when the extension (and therefore the key) does change. */
export function expenseReceiptKey(organizationId: string, expenseId: string, ext: "webp" | "pdf"): string {
  return `${organizationId}/expenses/${expenseId}.${ext}`;
}

/** Inventory purchase bills share the same private bucket, signing rules,
 * upload path and rollout strategy as expense receipts. */
export function inventoryPurchaseReceiptKey(
  organizationId: string,
  purchaseId: string,
  ext: "webp" | "pdf",
): string {
  return `${organizationId}/inventory-purchases/${purchaseId}.${ext}`;
}

async function legacyR2UploadReceipt(
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ error: string | null }> {
  try {
    const { client, bucket } = r2Client("legacy");
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
    );
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't upload this receipt." };
  }
}

export async function uploadExpenseReceipt(
  supabase: SupabaseClient<Database>,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ error: string | null }> {
  if (resolveStorageProvider() !== "r2") {
    const { error } = await supabase.storage
      .from(EXPENSE_RECEIPTS_BUCKET)
      .upload(key, buffer, { contentType, upsert: true });
    return { error: error ? error.message : null };
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedWrite(mode, key, buffer, contentType, {
    legacyWrite: legacyR2UploadReceipt,
    targetWrite: async (k, b, ct) => {
      try {
        await uploadToR2Target("private", k, b, ct);
        return { error: null };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : "Couldn't mirror this receipt to the private bucket.",
        };
      }
    },
  });
  if (mirrorError) {
    console.error(
      `expense-receipt-storage: mirrored write to the private bucket failed for ${key}: ${mirrorError}`,
    );
  }
  return { error };
}

async function legacyR2RemoveReceipt(key: string): Promise<void> {
  const { client, bucket } = r2Client("legacy");
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Best-effort delete — same convention as every other storage module in
 * this app: an orphaned object is a log line, never a user-facing error. */
export async function deleteExpenseReceiptObject(supabase: SupabaseClient<Database>, key: string): Promise<void> {
  if (resolveStorageProvider() !== "r2") {
    const { error } = await supabase.storage.from(EXPENSE_RECEIPTS_BUCKET).remove([key]);
    if (error) {
      console.error(`expense-receipt-storage: couldn't remove ${key}: ${error.message}`);
    }
    return;
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedRemove(mode, key, {
    legacyRemove: legacyR2RemoveReceipt,
    targetRemove: (k) => removeFromR2Target("private", k),
  });
  if (error) {
    console.error(`expense-receipt-storage: couldn't remove ${key}: ${error}`);
  }
  if (mirrorError) {
    console.error(
      `expense-receipt-storage: mirrored delete on the private bucket failed for ${key}: ${mirrorError}`,
    );
  }
}

async function legacySignedReceiptUrl(key: string): Promise<string | null> {
  try {
    const { client, bucket } = r2Client("legacy");
    return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: PRIVATE_SIGNED_URL_TTL_SECONDS,
    });
  } catch (err) {
    console.error(
      `expense-receipt-storage: couldn't sign ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** Resolves a stored key into a signed URL for viewing/downloading. `null`
 * input returns `null` — most expenses have no receipt at all. */
export async function getExpenseReceiptUrl(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  key: string | null | undefined,
): Promise<string | null> {
  if (!key) return null;
  try {
    assertPrivateObjectKeyAccess(key, organizationId);
    if (resolveStorageProvider() !== "r2") {
      const { data, error } = await supabase.storage
        .from(EXPENSE_RECEIPTS_BUCKET)
        .createSignedUrl(key, PRIVATE_SIGNED_URL_TTL_SECONDS);
      if (error) {
        console.error(`expense-receipt-storage: couldn't sign ${key}: ${error.message}`);
        return null;
      }
      return data.signedUrl;
    }

    const mode = resolveR2RolloutMode();
    const { result } = await routedRead<string | null>(mode, key, {
      legacyRead: (k) => legacySignedReceiptUrl(k),
      targetRead: (k) => signR2TargetGetUrl("private", k, PRIVATE_SIGNED_URL_TTL_SECONDS),
      targetExists: (k) => existsInR2Target("private", k),
      targetConfigured: isR2TargetConfigured("private"),
    });
    return result;
  } catch (err) {
    console.error(
      `expense-receipt-storage: couldn't sign ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** id → signed URL for every expense that has a receipt on file. */
export async function getExpenseReceiptUrls(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  expenses: { id: string; receipt_path: string | null }[],
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    expenses
      .filter((e) => e.receipt_path)
      .map(
        async (e) =>
          [e.id, await getExpenseReceiptUrl(supabase, organizationId, e.receipt_path)] as const,
      ),
  );
  const out: Record<string, string> = {};
  for (const [id, url] of entries) if (url) out[id] = url;
  return out;
}
