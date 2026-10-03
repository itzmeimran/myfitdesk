"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { replaceGymLogo, removeGymLogo } from "@/features/settings/actions";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { ButtonLabel } from "@/components/ButtonLabel";
import { UploadImageIcon } from "@/core/ui/icons";

/**
 * Owner-only gym logo uploader for Settings — always available, any number
 * of times, whether or not a logo is already set. The bytes are sent to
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
 *
 * NOT gated behind organizations_lock_identity_fields (the DB trigger that
 * locks the gym's name/address/phone after onboarding) — that trigger never
 * covered logo_url. An earlier version of this component still hid the
 * upload control once a logo was set ("contact MyFitDesk Admin to change"),
 * which was a UI-only restriction with no backend enforcement behind it;
 * replaceGymLogo itself has never checked whether a logo already exists.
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

  async function handleRemove() {
    if (pending) return;
    setPending(true);
    try {
      const result = await removeGymLogo();
      if (result.error) { toast.error(result.error); return; }
      setPreviewUrl(null);
      toast.success("Logo removed.");
      router.refresh();
    } catch { toast.error("Couldn't remove this logo. Try again."); }
    finally { setPending(false); }
  }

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
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
            className="flex items-center text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={UploadImageIcon} pending={pending}>
              {pending ? "Uploading…" : previewUrl ? "Replace logo" : "Upload logo"}
            </ButtonLabel>
          </button>
          {previewUrl ? <button type="button" disabled={pending} onClick={handleRemove} className="min-h-[44px] text-[12px] font-bold text-accent underline disabled:opacity-60">Remove logo</button> : null}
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
