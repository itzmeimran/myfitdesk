"use client";

import { useRef, useState } from "react";
import { AccountAvatar } from "@/components/AccountAvatar";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { AVATAR_MAX_SIZE_LABEL, MAX_AVATAR_UPLOAD_BYTES } from "@/core/storage/avatar-limits";
import { UploadImageIcon } from "@/core/ui/icons";
import { saveProfilePhoto } from "../profile-photo-action";

export function ProfilePhotoUpload({ revision, initials }: { revision?: string | null; initials: string }) {
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [pending, setPending] = useState(false);

  async function upload(file?: File) {
    if (!file || pending) return;
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      toast.error(`Choose a photo up to ${AVATAR_MAX_SIZE_LABEL}.`);
      return;
    }
    setPending(true);
    try {
      const data = new FormData();
      data.set("file", file);
      const result = await saveProfilePhoto(data);
      if (result.error) toast.error(result.error);
      else toast.success("Profile picture saved.");
    } catch {
      toast.error("Couldn't upload your picture. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return <div className="flex items-center gap-4">
    <AccountAvatar revision={revision} initials={initials} size={52} />
    <div className="min-w-0">
      <Button type="button" variant="secondary" size="sm" icon={UploadImageIcon} pending={pending}
        pendingLabel="Uploading…" onClick={() => input.current?.click()}>
        {revision ? "Replace profile picture" : "Upload profile picture"}
      </Button>
      <p className="mt-1 text-xs text-mute">Up to {AVATAR_MAX_SIZE_LABEL}.</p>
    </div>
    <input ref={input} type="file" accept="image/*" hidden onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      void upload(file);
    }} />
  </div>;
}
