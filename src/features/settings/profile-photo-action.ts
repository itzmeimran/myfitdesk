"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { AVATAR_MAX_SIZE_LABEL, MAX_AVATAR_UPLOAD_BYTES } from "@/core/storage/avatar-limits";
import { processAvatarImage } from "@/core/storage/process-avatar-image";

export async function saveProfilePhoto(data: FormData) {
  const { userId } = await getSessionContext();
  const file = data.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose an image file." };
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) return { error: `Choose a photo up to ${AVATAR_MAX_SIZE_LABEL}.` };
  let processed;
  try {
    processed = await processAvatarImage(Buffer.from(await file.arrayBuffer()));
  } catch {
    return { error: "Choose a valid image file." };
  }
  const client = await createClient();
  const { error } = await client.from("account_profile_photos").upsert({
    user_id: userId,
    revision: randomUUID(),
    photo: "\\x" + processed.buffer.toString("hex"),
  });
  if (error) return { error: "Couldn't save the profile picture. Please try again." };
  revalidatePath("/dashboard", "layout");
  return { error: null };
}
