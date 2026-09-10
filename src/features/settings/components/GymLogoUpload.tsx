"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { replaceGymLogo, removeGymLogo } from "@/features/settings/actions";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { ButtonLabel } from "@/components/ButtonLabel";
import { UploadImageIcon, DeleteIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * Owner-only gym logo uploader for Settings. The bytes are sent to
 * replaceGymLogo (features/settings/actions.ts) as a Server Action
 * argument, the same imperative-FormData pattern MemberAvatarUpload uses —
 * processed with Sharp and uploaded through the storage-provider-
 * independent gym-logo service (core/storage/gym-logo-storage.ts: Supabase
 * Storage today, Cloudflare R2 once AVATAR_STORAGE_PROVIDER=r2) rather than
 * the old client-side canvas-resize-then-direct-upload path, which could
 * only ever target Supabase and never re-validated the uploaded bytes were
 * really an image. Falls back to the same ink/hi monogram badge every other
 * gym-initials spot in this app uses (BranchSwitchSheet's header badge,
 * ReceiptPreview) when no logo is set — this component's preview is just
 * that same convention made editable.
 */
export function GymLogoUpload({
  gymName,
  logoUrl,
}: {
  gymName: string;
  logoUrl: string | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(logoUrl);

  const initials = gymName.slice(0, 2).toUpperCase();

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file || pending) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file.");
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      toast.error(`Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
      return;
    }

    setPending(true);
    const localPreview = URL.createObjectURL(file);
    setPreviewUrl(localPreview);

    try {
      const formData = new FormData();
      formData.set("file", file);
      const result = await replaceGymLogo(formData);
      if (result.error || !result.url) {
        throw new Error(result.error ?? "Couldn't upload this logo.");
      }
      setPreviewUrl(result.url);
      toast.success("Logo updated.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(logoUrl);
      toast.error(err instanceof Error ? err.message : "Couldn't update the logo. Please try again.");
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
      const result = await removeGymLogo();
      if (result.error) throw new Error(result.error);
      toast.success("Logo removed.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(previous);
      toast.error(err instanceof Error ? err.message : "Couldn't remove the logo. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-3.5 border-[1.5px] border-line p-4">
      <span className="flex h-14 w-14 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-ink bg-ink text-[16px] font-bold text-hi">
        {previewUrl ? (
          <img src={previewUrl} alt={`${gymName} logo`} className="h-full w-full object-contain bg-paper" />
        ) : (
          initials
        )}
      </span>
      <div className="flex flex-1 flex-col gap-1">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Gym logo</span>
        <p className="text-[11px] text-mute2">
          Shown on receipts in place of the initials badge. PNG or JPG works best.
        </p>
        <div className="mt-1 flex items-center gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
            className="flex items-center text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={UploadImageIcon} pending={pending}>
              {pending ? "Uploading…" : previewUrl ? "Change logo" : "Upload logo"}
            </ButtonLabel>
          </button>
          {previewUrl && !pending ? (
            <button
              type="button"
              onClick={handleRemove}
              className="flex items-center gap-2 text-[11.5px] font-bold text-mute hover:text-accent"
            >
              <DeleteIcon size={ICON_SIZE.button} aria-hidden />
              Remove
            </button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>
    </div>
  );
}
