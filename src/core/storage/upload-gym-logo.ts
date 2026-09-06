"use client";

import { createClient } from "@/core/db/browser-client";

const MAX_DIMENSION = 480;
const JPEG_QUALITY = 0.9;

/** Resizes/compresses a logo client-side before it ever leaves the browser
 * — larger max dimension than a member avatar (now processed server-side
 * with Sharp, see core/storage/process-avatar-image.ts) since a logo gets
 * drawn fairly large on the receipt image, not just a small avatar
 * circle. */
function resizeImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
      const width = Math.round(img.width * scale);
      const height = Math.round(img.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Couldn't process this image."));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't process this image."))),
        "image/jpeg",
        JPEG_QUALITY,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That doesn't look like a valid image."));
    };
    img.src = url;
  });
}

/**
 * Uploads a gym's logo directly from the browser to Supabase Storage
 * (RLS-gated by the gym-logos bucket policies — see migration 0018, owner
 * -only unlike member-avatars), so the image bytes never pass through a
 * Server Action. Returns the public URL to persist via setGymLogo(); the
 * caller decides when to call that.
 */
export async function uploadGymLogo(
  file: File,
  organizationId: string,
): Promise<{ url: string | null; error: string | null }> {
  if (!file.type.startsWith("image/")) {
    return { url: null, error: "Choose an image file." };
  }

  let resized: Blob;
  try {
    resized = await resizeImage(file);
  } catch (err) {
    return { url: null, error: err instanceof Error ? err.message : "Couldn't process this image." };
  }

  const supabase = createClient();
  const path = `${organizationId}/logo-${Date.now()}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("gym-logos")
    .upload(path, resized, { contentType: "image/jpeg", upsert: false });

  if (uploadError) {
    return { url: null, error: `Couldn't upload this logo: ${uploadError.message}` };
  }

  const { data } = supabase.storage.from("gym-logos").getPublicUrl(path);
  return { url: data.publicUrl, error: null };
}
