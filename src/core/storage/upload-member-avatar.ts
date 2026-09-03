"use client";

import { createClient } from "@/core/db/browser-client";

const MAX_DIMENSION = 320;
const JPEG_QUALITY = 0.85;

/** Resizes/compresses an image file client-side before it ever leaves the
 * browser — a member photo doesn't need to be full camera resolution, and
 * shrinking here keeps the upload fast and the stored file small. */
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
 * Uploads directly from the browser to Supabase Storage (RLS-gated by the
 * member-avatars bucket policies — see migration 0015), so the image bytes
 * never pass through a Server Action. Returns the public URL to persist via
 * setMemberAvatar(); the caller decides when to call that (e.g. after
 * createMember succeeds and a real memberId exists).
 */
export async function uploadMemberAvatar(
  file: File,
  organizationId: string,
  memberId: string,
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
  const path = `${organizationId}/${memberId}-${Date.now()}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("member-avatars")
    .upload(path, resized, { contentType: "image/jpeg", upsert: false });

  if (uploadError) {
    return { url: null, error: `Couldn't upload this photo: ${uploadError.message}` };
  }

  const { data } = supabase.storage.from("member-avatars").getPublicUrl(path);
  return { url: data.publicUrl, error: null };
}
