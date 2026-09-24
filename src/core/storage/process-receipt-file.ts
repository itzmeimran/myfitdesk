import "server-only";

import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { processIdCardImage } from "@/core/storage/process-id-card-image";

export type ProcessedReceipt = { buffer: Buffer; contentType: string; ext: "webp" | "pdf" };

/** Shared validator/normalizer for private financial attachments. PDFs are
 * retained; JPG/PNG/WebP images are normalized to WebP using the same image
 * pipeline already used by Expenses. */
export async function processReceiptFile(
  file: File,
): Promise<ProcessedReceipt | { error: string } | null> {
  if (file.size === 0) return null;
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf && !file.type.startsWith("image/")) {
    return { error: "Choose a JPG, PNG, WebP or PDF file." };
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
    const processed = await processIdCardImage(Buffer.from(await file.arrayBuffer()));
    return { buffer: processed.buffer, contentType: processed.contentType, ext: "webp" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't process this image." };
  }
}
