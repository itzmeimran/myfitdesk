"use client";

import { useEffect, useRef, useState } from "react";
import { CancelIcon, RefreshIcon } from "@/core/ui/icons";

/**
 * A full-screen in-page camera, built on `getUserMedia` + a `<video>`
 * preview + a `<canvas>` snapshot — deliberately NOT `<input type="file"
 * capture>`. That attribute hands the shot back through the OS's native
 * Camera app, and on a lot of Android devices/OEM skins the return trip
 * tries to pass the full-resolution photo through a Binder IPC call, which
 * has a hard ~1MB transfer ceiling — a modern camera photo blows past that
 * and the OS surfaces it as "Unable to complete previous operation due to
 * low memory," which looks like an app bug but is really a native-intent
 * plumbing limit. Grabbing the frame ourselves from a live stream never
 * invokes that intent, so this class of crash can't happen on any device.
 *
 * `onCapture` receives a real `File` (JPEG) — a drop-in replacement for
 * whatever a file-picker `<input>` would have handed the caller.
 */
export function CameraCaptureSheet({
  open,
  onClose,
  onCapture,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function start() {
      setError(null);
      setReady(false);
      setCapturedUrl(null);
      setCapturedBlob(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Camera isn't available in this browser. Use Upload photo instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1280 }, height: { ideal: 1280 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setReady(true);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Camera access was denied. Allow camera access, or use Upload photo instead."
            : "Couldn't open the camera. Use Upload photo instead.",
        );
      }
    }
    start();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facingMode]);

  function handleClose() {
    stopStream();
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    onClose();
  }

  function handleCapture() {
    const video = videoRef.current;
    if (!video || !ready || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setCapturedBlob(blob);
        setCapturedUrl(URL.createObjectURL(blob));
      },
      "image/jpeg",
      0.9,
    );
  }

  function handleRetake() {
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    setCapturedUrl(null);
    setCapturedBlob(null);
  }

  function handleUse() {
    if (!capturedBlob) return;
    const file = new File([capturedBlob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" });
    stopStream();
    onCapture(file);
    onClose();
  }

  if (!open) return null;

  return (
    <div className="fade-in fixed inset-0 z-50 flex flex-col bg-ink">
      <div className="flex items-center justify-between p-4">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-paper/70">Take photo</span>
        <div className="flex items-center gap-1">
          {!error && !capturedUrl ? (
            <button
              type="button"
              aria-label="Switch camera"
              onClick={() => setFacingMode((m) => (m === "environment" ? "user" : "environment"))}
              className="flex h-10 w-10 items-center justify-center rounded-full text-paper"
            >
              <RefreshIcon size={18} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-paper"
          >
            <CancelIcon size={20} aria-hidden />
          </button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        {/* Always mounted, never conditionally swapped for the <img> below —
            `srcObject` lives on this specific DOM node, and unmounting it
            (e.g. a naive ternary against `capturedUrl`) silently drops the
            live stream: Retake would bring back a video element with no
            stream attached, showing black with 0x0 dimensions. Visibility
            is toggled with `hidden` instead, which never touches the node. */}
        <video
          ref={videoRef}
          playsInline
          muted
          className={`max-h-full max-w-full object-contain ${error || capturedUrl ? "hidden" : ""}`}
        />
        {error ? (
          <p className="max-w-xs px-6 text-center text-[13px] text-paper/80">{error}</p>
        ) : capturedUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={capturedUrl} alt="Captured preview" className="max-h-full max-w-full object-contain" />
        ) : null}
      </div>

      <div className="flex items-center justify-center gap-6 p-6">
        {error ? (
          <button
            type="button"
            onClick={handleClose}
            className="press-scale bg-paper px-5 py-3 text-[12px] font-bold uppercase tracking-[0.1em] text-ink"
          >
            Close
          </button>
        ) : capturedUrl ? (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="press-scale border-[1.5px] border-paper/50 px-5 py-3 text-[12px] font-bold uppercase tracking-[0.1em] text-paper"
            >
              Retake
            </button>
            <button
              type="button"
              onClick={handleUse}
              className="press-scale bg-accent px-5 py-3 text-[12px] font-bold uppercase tracking-[0.1em] text-on-accent"
            >
              Use photo
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label="Capture"
            disabled={!ready}
            onClick={handleCapture}
            className="press-scale flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-full border-[3px] border-paper disabled:opacity-40"
          >
            <span className="h-12 w-12 rounded-full bg-paper" />
          </button>
        )}
      </div>
    </div>
  );
}
