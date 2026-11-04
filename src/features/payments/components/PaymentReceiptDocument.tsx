"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ReceiptData } from "@/features/payments/receipt-data";
import {
  renderReceiptCanvas,
  renderReceiptCanvasImmediate,
  type RenderedReceiptCanvas,
} from "@/features/payments/receipt-image";
import { WIDTH } from "@/features/payments/receipt-image-core";
import { ZoomInIcon, ZoomOutIcon } from "@/core/ui/icons";

const VIEWER_PAD = 0;
const ZOOM_OFFER_BELOW = 0.92;

/**
 * The reusable payment-receipt document used by every browser surface.
 * It draws the shared receipt renderer directly into a lightweight preview
 * canvas, so the sheet does not wait for the high-resolution PNG encoder.
 * Download, PDF, print, WhatsApp and email use the same layout routine.
 */
export function PaymentReceiptDocument({ data }: { data: ReceiptData }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState<{ data: ReceiptData; cssHeight: number; failed: boolean } | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useLayoutEffect(() => {
    let active = true;
    const paint = (receipt: RenderedReceiptCanvas) => {
      if (!active) return;
      const displayCanvas = canvasRef.current;
      const displayContext = displayCanvas?.getContext("2d");
      if (!displayCanvas || !displayContext) throw new Error("Canvas 2D context is unavailable.");
      displayCanvas.width = receipt.canvas.width;
      displayCanvas.height = receipt.canvas.height;
      displayContext.drawImage(receipt.canvas, 0, 0);
      setRendered({ data, cssHeight: receipt.height, failed: false });
    };

    try {
      // Layout effects run before paint, so the user sees a complete receipt
      // on the first frame instead of a “Preparing receipt…” interstitial.
      paint(renderReceiptCanvasImmediate(data));
    } catch {
      // The async path below still gets a chance to recover.
    }

    void renderReceiptCanvas(data)
      .then(paint)
      .catch(() => {
        if (active) setRendered({ data, cssHeight: 220, failed: true });
      });

    return () => {
      active = false;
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
            <canvas
              ref={canvasRef}
              aria-label={`Payment receipt for ${data.member.name || "member"}`}
              className={currentReceipt && !currentReceipt.failed ? "block" : "hidden"}
              style={{ width: WIDTH, height: cssHeight }}
            />
            {!currentReceipt ? (
              <div
                className="flex items-center justify-center text-[12px] font-semibold uppercase tracking-[0.12em] text-[#a99d92]"
                style={{ width: WIDTH, height: cssHeight }}
                role="status"
              >
                Preparing receipt…
              </div>
            ) : currentReceipt.failed ? (
              <div className="flex h-[220px] items-center justify-center px-8 text-center text-sm text-[#d7cbc0]" role="alert">
                The receipt preview could not be prepared. You can close this sheet and try again.
              </div>
            ) : null}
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
