"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { uploadMemberAvatar } from "@/core/storage/upload-member-avatar";
import { setMemberAvatar } from "@/features/members/actions";
import { Avatar } from "@/components/Avatar";
import { ButtonLabel } from "@/components/ButtonLabel";
import { UploadImageIcon, DeleteIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * Change/remove an existing member's photo from the Edit member sheet —
 * reuses the exact uploadMemberAvatar()/setMemberAvatar() pair
 * AddMemberWizard's step 1 already uses for a brand-new member, plus the
 * same immediate-persist pattern GymLogoUpload uses for the gym logo
 * (upload to Storage client-side, then a Server Action just writes the
 * URL, with its own toast + rollback-on-error). AddMemberWizard defers
 * that network call until a memberId exists; here one already does, so
 * there's nothing to defer past — the photo saves as soon as it's picked,
 * independent of the surrounding name/phone/email form, so editing those
 * fields can never accidentally touch the avatar.
 */
export function MemberAvatarUpload({
  memberId,
  organizationId,
  name,
  avatarUrl,
}: {
  memberId: string;
  organizationId: string;
  name: string;
  avatarUrl: string | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(avatarUrl);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file || pending) return;

    setPending(true);
    const previous = previewUrl;
    const localPreview = URL.createObjectURL(file);
    setPreviewUrl(localPreview);

    try {
      const uploadResult = await uploadMemberAvatar(file, organizationId, memberId);
      if (uploadResult.error || !uploadResult.url) {
        throw new Error(uploadResult.error ?? "Couldn't upload this photo.");
      }
      const saveResult = await setMemberAvatar(memberId, uploadResult.url);
      if (saveResult.error) {
        throw new Error(saveResult.error);
      }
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

  async function handleRemove() {
    if (pending) return;
    setPending(true);
    const previous = previewUrl;
    setPreviewUrl(null);
    try {
      const result = await setMemberAvatar(memberId, null);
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
        <button
          type="button"
          disabled={pending}
          onClick={() => inputRef.current?.click()}
          className="flex items-center gap-2 text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={UploadImageIcon} pending={pending}>
            {pending ? "Uploading…" : previewUrl ? "Change photo" : "Add photo"}
          </ButtonLabel>
        </button>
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
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
    </div>
  );
}
