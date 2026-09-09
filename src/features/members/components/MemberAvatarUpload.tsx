"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { replaceMemberAvatar, removeMemberAvatar } from "@/features/members/actions";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { Avatar } from "@/components/Avatar";
import { ButtonLabel } from "@/components/ButtonLabel";
import { CameraCaptureSheet } from "@/components/CameraCaptureSheet";
import { UploadImageIcon, CameraIcon, DeleteIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * Change/remove an existing member's photo from the Edit member sheet.
 * Reuses replaceMemberAvatar/removeMemberAvatar (features/members/actions.ts)
 * — the same shared, server-side (Sharp resize/compress + storage cleanup)
 * pair AddMemberForm's create flow calls for a brand-new member — with the
 * same immediate-persist pattern GymLogoUpload uses for the gym logo (pick
 * → upload → toast, with rollback-on-error). AddMemberForm defers that
 * call until a memberId exists; here one already does, so there's nothing
 * to defer past — the photo saves as soon as it's picked, independent of
 * the surrounding name/phone/email form, so editing those fields can never
 * accidentally touch the avatar.
 *
 * "Take photo" opens `CameraCaptureSheet` (an in-page getUserMedia camera)
 * rather than an `<input capture>` file input — the latter hands the shot
 * back through the OS's native Camera app, which on many Android devices
 * fails with "Unable to complete previous operation due to low memory"
 * trying to pass a full-resolution photo through a Binder IPC call. Both
 * paths land on the same `handleFile`, so the upload/validation logic is
 * identical either way.
 */
export function MemberAvatarUpload({
  memberId,
  name,
  avatarUrl,
}: {
  memberId: string;
  name: string;
  avatarUrl: string | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(avatarUrl);
  const [cameraOpen, setCameraOpen] = useState(false);

  async function handleFile(file: File | null) {
    if (!file || pending) return;

    // Fast client-side checks for immediate feedback — the server re-checks
    // both (type by actually decoding the image, size authoritatively) and
    // never trusts these, since a request can always bypass this form.
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file.");
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      toast.error(`Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
      return;
    }

    setPending(true);
    const previous = previewUrl;
    const localPreview = URL.createObjectURL(file);
    setPreviewUrl(localPreview);

    try {
      const formData = new FormData();
      formData.set("file", file);
      const result = await replaceMemberAvatar(memberId, formData);
      if (result.error || !result.url) {
        throw new Error(result.error ?? "Couldn't upload this photo.");
      }
      setPreviewUrl(result.url);
      toast.success("Photo updated.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(previous);
      toast.error(err instanceof Error ? err.message : "Couldn't update the photo. Please try again.");
    } finally {
      URL.revokeObjectURL(localPreview);
      setPending(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    await handleFile(file);
  }

  async function handleRemove() {
    if (pending) return;
    setPending(true);
    const previous = previewUrl;
    setPreviewUrl(null);
    try {
      const result = await removeMemberAvatar(memberId);
      if (result.error) throw new Error(result.error);
      toast.success("Photo removed.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(previous);
      toast.error(err instanceof Error ? err.message : "Couldn't remove the photo. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Avatar url={previewUrl} name={name} size={52} />
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => setCameraOpen(true)}
            className="flex items-center gap-2 text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={CameraIcon} pending={pending}>
              {pending ? "Uploading…" : "Take photo"}
            </ButtonLabel>
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={UploadImageIcon} pending={pending}>
              {pending ? "Uploading…" : previewUrl ? "Change photo" : "Upload photo"}
            </ButtonLabel>
          </button>
        </div>
        {previewUrl && !pending ? (
          <button
            type="button"
            onClick={handleRemove}
            className="flex items-center gap-2 text-[11px] font-bold text-mute hover:text-accent"
          >
            <DeleteIcon size={ICON_SIZE.button} aria-hidden />
            Remove photo
          </button>
        ) : null}
      </div>
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
      <CameraCaptureSheet
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => {
          void handleFile(file);
        }}
      />
    </div>
  );
}
