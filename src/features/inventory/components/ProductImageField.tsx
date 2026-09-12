"use client";

import { useEffect, useRef, useState } from "react";
import { DeleteIcon, InventoryIcon, UploadImageIcon } from "@/core/ui/icons";
import {
  CLIENT_RESIZE_MAX_EDGE,
  CLIENT_RESIZE_THRESHOLD_BYTES,
  HEIC_UNSUPPORTED,
  MAX_PRODUCT_IMAGE_UPLOAD_BYTES,
  PRODUCT_IMAGE_MAX_SIZE_LABEL,
} from "@/core/storage/product-image-limits";

/** iPhone photos. The server's Sharp build decodes AVIF but not HEVC-based
 * HEIC, so a HEIC file must be converted in the browser or not sent at all. */
export function isHeic(file: File): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** Shrinks a large photo in the browser before it's sent — a phone camera
 * shot is routinely 5–10 MB, and Vercel refuses a function request body
 * over 4.5 MB before the server action ever runs. This is only the "get it
 * there" step; the server re-compresses to WebP with Sharp regardless, so
 * the quality chosen here barely matters. A HEIC is always converted,
 * whatever its size (Safari can decode it; Chrome can't). Returns the
 * original file if the browser can't decode it — the caller decides what
 * that means. */
async function downscaleForUpload(file: File): Promise<File> {
  const heic = isHeic(file);
  if (!heic && file.size <= CLIENT_RESIZE_THRESHOLD_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, CLIENT_RESIZE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return file;
    // A converted HEIC is kept even if the JPEG is larger — the original can't be read at all.
    if (!heic && blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** The product photo picker — an `<input type="file" name="image">` inside
 * the product form, so the server action receives the file in the same
 * FormData as every other field. `removeImage` is submitted only when the
 * owner clears an existing photo on the edit form. */
export function ProductImageField({ existingUrl }: { existingUrl?: string | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(existingUrl ?? null);
  const [removed, setRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(() => {
    const form = inputRef.current?.form;
    const onReset = () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
      setPreview(existingUrl ?? null);
      setRemoved(false);
      setError(null);
    };
    form?.addEventListener("reset", onReset);
    return () => {
      form?.removeEventListener("reset", onReset);
    };
  }, [existingUrl]);

  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setError(null);
    if (!file) return;
    // A HEIC is let through to conversion even with an empty MIME type —
    // Chrome on Windows reports "" for .heic when no HEIF codec is installed.
    if (!isHeic(file) && !file.type.startsWith("image/")) {
      input.value = "";
      setError("Choose an image file.");
      return;
    }
    setBusy(true);
    const ready = await downscaleForUpload(file);
    setBusy(false);
    if (isHeic(ready)) {
      // Conversion failed, and the server can't read HEIC — stop here with
      // instructions rather than upload something that will be refused.
      input.value = "";
      setError(HEIC_UNSUPPORTED);
      return;
    }
    if (ready.size > MAX_PRODUCT_IMAGE_UPLOAD_BYTES) {
      input.value = "";
      setError(`Image size must be less than ${PRODUCT_IMAGE_MAX_SIZE_LABEL}.`);
      return;
    }
    if (ready !== file) {
      const dt = new DataTransfer();
      dt.items.add(ready);
      input.files = dt.files;
    }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(ready);
    setPreview(objectUrl.current);
    setRemoved(false);
  }

  function clear() {
    if (inputRef.current) inputRef.current.value = "";
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPreview(null);
    setRemoved(Boolean(existingUrl));
    setError(null);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Product image (optional)</span>
      <div className="flex items-center gap-3 border-[1.5px] border-line p-2.5">
        <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- blob: previews and presigned R2 URLs can't go through next/image's optimizer
            <img src={preview} alt="Product preview" className="h-full w-full object-cover" />
          ) : (
            <InventoryIcon size={22} aria-hidden className="text-mute" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap gap-2">
            <label
              className={`flex cursor-pointer items-center gap-1.5 border-[1.5px] border-ink px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] transition hover:bg-ink hover:text-paper ${
                busy ? "pointer-events-none opacity-60" : ""
              }`}
            >
              <UploadImageIcon size={13} aria-hidden />
              {busy ? "Preparing…" : preview ? "Replace" : "Upload"}
              <input
                ref={inputRef}
                type="file"
                name="image"
                accept="image/*"
                onChange={onPick}
                className="sr-only"
              />
            </label>
            {preview ? (
              <button
                type="button"
                onClick={clear}
                className="flex items-center gap-1.5 border-[1.5px] border-line px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent"
              >
                <DeleteIcon size={13} aria-hidden /> Remove
              </button>
            ) : null}
          </div>
          <span className="text-[10.5px] text-mute">
            JPG, PNG or WebP. Compressed automatically before it&apos;s stored.
          </span>
        </div>
      </div>
      {removed ? <input type="hidden" name="removeImage" value="on" /> : null}
      {error ? <span className="text-[11px] font-medium text-accent">{error}</span> : null}
    </div>
  );
}
