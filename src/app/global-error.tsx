"use client";

import { RefreshIcon } from "@/core/ui/icons";

/**
 * Last-resort boundary: this only renders when the *root layout itself*
 * fails, which means it replaces `layout.tsx` entirely and must supply its
 * own `<html>` and `<body>`.
 *
 * Everything here is inline-styled on purpose. The root layout is what loads
 * `globals.css` and the two next/font families, so at this point no Tailwind
 * class and no brand font is guaranteed to resolve — a Tailwind-styled
 * fallback would render as unstyled text exactly when it matters most. The
 * hex values are the "Clay & Rust" tokens copied literally from globals.css.
 */

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ede4d6",
          color: "#1b1512",
          fontFamily:
            "'Space Grotesk', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
          padding: "24px",
        }}
      >
        <div style={{ maxWidth: "360px", textAlign: "center" }}>
          <div
            aria-hidden="true"
            style={{
              width: "48px",
              height: "48px",
              margin: "0 auto 20px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1.5px solid #bf3b15",
              background: "rgba(191,59,21,0.08)",
              color: "#bf3b15",
              fontSize: "22px",
              fontWeight: 700,
            }}
          >
            !
          </div>

          <h1 style={{ fontSize: "19px", lineHeight: 1.25, margin: "0 0 8px" }}>
            MyFitDesk couldn&apos;t start
          </h1>
          <p style={{ fontSize: "13.5px", lineHeight: 1.6, color: "#6f6259", margin: "0 0 20px" }}>
            Something failed before the app could load. Your gym&apos;s data is safe — nothing was
            changed. Try again in a moment.
          </p>

          <button
            type="button"
            onClick={reset}
            style={{
              width: "100%",
              minHeight: "44px",
              padding: "0 20px",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              border: "none",
              cursor: "pointer",
              background: "#bf3b15",
              color: "#f7f2ea",
              fontSize: "12.5px",
              fontWeight: 700,
              fontFamily: "inherit",
            }}
          >
            <RefreshIcon size={15} aria-hidden />
            Try again
          </button>

          {error.digest ? (
            <p style={{ fontSize: "11px", color: "#b3a99d", marginTop: "16px" }}>
              Reference <span style={{ userSelect: "all" }}>{error.digest}</span>
            </p>
          ) : null}
        </div>
      </body>
    </html>
  );
}
