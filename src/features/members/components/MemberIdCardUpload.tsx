"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { replaceMemberIdCard, removeMemberIdCard } from "@/features/members/actions";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL, ID_CARD_ACCEPT, isPdfPath } from "@/core/storage/avatar-limits";
import { ButtonLabel } from "@/components/ButtonLabel";
import { UploadImageIcon, DeleteIcon, CardIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * A member's optional second photo slot — an ID card — right next to the
 * existing profile-picture upload in the Edit member sheet. Deliberately
 * the same upload/preview/replace/remove pattern as `MemberAvatarUpload`
 * (immediate-persist on pick, toast + rollback-on-error, same size/type
 * limits) rather than a copy of that component wholesale: an ID card is
 * shown as a rectangular document preview, not a circular avatar, so it
 * needs its own small preview box instead of reusing `<Avatar>`.
 */
export function MemberIdCardUpload({
  memberId,
  idCardUrl,
}: {
  memberId: string;
  idCardUrl: string | null;
}) {
  const toast = useToast();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(idCardUrl);
  const [isPdf, setIsPdf] = useState(() => isPdfPath(idCardUrl));

  async function handleFile(file: File | null) {
    if (!file || pending) return;

    const filePdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!filePdf && !file.type.startsWith("image/")) {
      toast.error("Choose a JPG, PNG or PDF file.");
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      toast.error(`File size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
      return;
    }

    setPending(true);
    const previous = previewUrl;
    const previousIsPdf = isPdf;
    const localPreview = filePdf ? null : URL.createObjectURL(file);
    setPreviewUrl(localPreview);
    setIsPdf(filePdf);

    try {
      const formData = new FormData();
      formData.set("file", file);
      const result = await replaceMemberIdCard(memberId, formData);
      if (result.error || !result.url) {
        throw new Error(result.error ?? "Couldn't upload this ID card.");
      }
      setPreviewUrl(result.url);
      setIsPdf(filePdf);
      toast.success("ID card saved.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(previous);
      setIsPdf(previousIsPdf);
      toast.error(err instanceof Error ? err.message : "Couldn't save the ID card. Please try again.");
    } finally {
      if (localPreview) URL.revokeObjectURL(localPreview);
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
    const previousIsPdf = isPdf;
    setPreviewUrl(null);
    try {
      const result = await removeMemberIdCard(memberId);
      if (result.error) throw new Error(result.error);
      toast.success("ID card removed.");
      router.refresh();
    } catch (err) {
      setPreviewUrl(previous);
      setIsPdf(previousIsPdf);
      toast.error(err instanceof Error ? err.message : "Couldn't remove the ID card. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <span className="flex h-14 w-20 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
        {previewUrl && isPdf ? (
          <a
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open the full PDF"
            className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-mute"
          >
            <CardIcon size={18} aria-hidden />
            <span className="text-[8px] font-bold uppercase tracking-[0.08em]">PDF</span>
          </a>
        ) : previewUrl ? (
          <a
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="View the full-size ID card"
            className="flex h-full w-full"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed/blob URL, not something next/image should cache */}
            <img src={previewUrl} alt="Member ID card" className="h-full w-full object-cover" />
          </a>
        ) : (
          <CardIcon size={20} className="text-mute3" aria-hidden />
        )}
      </span>
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 text-[11.5px] font-bold text-accent disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={UploadImageIcon} pending={pending}>
              {pending ? "Uploading…" : previewUrl ? "Change ID card" : "Upload ID card"}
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
            Remove ID card
          </button>
        ) : (
          <span className="text-[10.5px] text-mute">Optional</span>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept={ID_CARD_ACCEPT}
        className="hidden"
        onChange={handleFileChange}
      />
    </div>
  );
}
