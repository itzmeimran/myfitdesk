"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReceiptData } from "@/features/payments/receipt-data";
import { renderReceiptPng } from "@/features/payments/receipt-image";
import { SCALE, WIDTH } from "@/features/payments/receipt-image-core";
import { ZoomInIcon, ZoomOutIcon } from "@/core/ui/icons";

const VIEWER_PAD = 0;
const ZOOM_OFFER_BELOW = 0.92;

/**
 * The reusable payment-receipt document used by every browser surface.
 * It displays the exact PNG produced by the shared receipt renderer, so the
 * sheet preview, download, PDF, print and WhatsApp image all have one visual
 * source of truth instead of parallel JSX and canvas implementations.
 */
export function PaymentReceiptDocument({ data }: { data: ReceiptData }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState<{ data: ReceiptData; url: string; cssHeight: number } | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void renderReceiptPng(data)
      .then((receipt) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(receipt.blob);
        setRendered({ data, url: objectUrl, cssHeight: receipt.height / SCALE });
      })
      .catch(() => {
        if (active) setRendered({ data, url: "", cssHeight: 220 });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [data]);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const measure = () => setAvailableWidth(outer.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => observer.disconnect();
  }, []);

  const currentReceipt = rendered?.data === data ? rendered : null;
  const fitScale = Math.min(1, Math.max(0.1, ((availableWidth ?? WIDTH) - VIEWER_PAD * 2) / WIDTH));
  const canZoom = fitScale < ZOOM_OFFER_BELOW;
  const scale = zoomed && canZoom ? 1 : fitScale;
  const cssHeight = currentReceipt?.cssHeight ?? 720;

  return (
    <div className="flex flex-col bg-[#14100e]">
      <div
        ref={outerRef}
        className={zoomed && canZoom ? "overflow-x-auto overscroll-x-contain" : "overflow-hidden"}
      >
        <div className="mx-auto" style={{ width: WIDTH * scale, height: cssHeight * scale }}>
          <div style={{ width: WIDTH, transform: `scale(${scale})`, transformOrigin: "top left" }}>
            {!currentReceipt ? (
              <div
                className="flex items-center justify-center text-[12px] font-semibold uppercase tracking-[0.12em] text-[#a99d92]"
                style={{ width: WIDTH, height: cssHeight }}
                role="status"
              >
                Preparing receipt…
              </div>
            ) : currentReceipt.url ? (
              // Blob URLs are already the final generated document; image optimization is neither useful nor supported.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentReceipt.url} alt={`Payment receipt for ${data.member.name || "member"}`} width={WIDTH} height={cssHeight} />
            ) : (
              <div className="flex h-[220px] items-center justify-center px-8 text-center text-sm text-[#d7cbc0]" role="alert">
                The receipt preview could not be prepared. You can close this sheet and try again.
              </div>
            )}
          </div>
        </div>
      </div>

      {canZoom ? (
        <button
          type="button"
          onClick={() => setZoomed((value) => !value)}
          aria-pressed={zoomed}
          className="press-scale flex min-h-[40px] items-center justify-center gap-1.5 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-mute3"
        >
          {zoomed ? <ZoomOutIcon className="h-3.5 w-3.5" aria-hidden /> : <ZoomInIcon className="h-3.5 w-3.5" aria-hidden />}
          {zoomed ? "Fit to screen" : "View actual size"}
        </button>
      ) : null}
    </div>
  );
}
