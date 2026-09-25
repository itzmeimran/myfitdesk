import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Otherwise Turbopack walks up looking for a workspace root and stops at
  // C:\Users\user because a stray package-lock.json lives there — pinning
  // it here removes that warning on every `next dev`.
  turbopack: {
    root: path.join(__dirname),
  },
  // @napi-rs/canvas (the WhatsApp payment-receipt image renderer,
  // src/features/payments/receipt-image-server.ts) ships a native addon
  // behind a small loader (`js-binding.js`) that does its own runtime
  // native-module resolution — Turbopack can't place that inside an ESM
  // chunk ("non-ecmascript placeable asset") and fails the whole build.
  // Marking it external tells Next to leave it as a plain Node `require`
  // at runtime instead of bundling it, which is exactly how Vercel's
  // Node.js serverless functions already run everything in
  // `node_modules` — the standard fix for a native dependency reached
  // from a Server Component or Route Handler. `sharp` (already used for
  // avatar/logo/product-image processing) doesn't need this entry only
  // because Next has had built-in special-casing for it specifically for
  // a while; @napi-rs/canvas has no such built-in handling yet.
  serverExternalPackages: ["@napi-rs/canvas"],
  // The two brand font files receipt-image-server.ts registers
  // (GlobalFonts.registerFromPath) are read via a runtime-built path
  // (`path.join(process.cwd(), "src/features/payments/server-fonts", …)`),
  // not a static import — Vercel's build-time file tracer can only follow
  // literal require()/import paths, so without this it would silently omit
  // these files from the deployed function and every WhatsApp receipt-image
  // render would fail in production with "no such file" despite working
  // here and in `next build`'s own local trace. The route that actually
  // renders the image can vary (any payment-recording path, plus the two
  // WhatsApp queue crons), so this targets every route rather than trying
  // to enumerate them all — the files are ~230KB combined, negligible per
  // function.
  outputFileTracingIncludes: {
    "/*": ["src/features/payments/server-fonts/**/*"],
  },
  // Every dashboard navigation is a fresh Server Component fetch today (see
  // CLAUDE.md's performance audit) — this lets the Router Cache reuse a
  // just-fetched page for a while on back/forward or a repeat click, instead
  // of always refetching, without adding a client data library.
  // `revalidatePath` after a mutation still forces a fresh fetch regardless
  // of this window, so nothing this session itself just changed can ever
  // show stale — this only governs "how long before we double-check a
  // screen nobody here has touched." 20s (the original value) meant almost
  // any real tab-switching session (open Members, glance at Payments, come
  // back to Members) landed outside the window and paid a full reload +
  // loading skeleton on every single revisit — reported directly as
  // "switching tabs keeps loading, even on revisit." Raised to a couple of
  // minutes so normal in-session navigation actually feels cached; a
  // genuinely long-idle tab (or a colleague's change this session has no
  // Realtime subscription for) still eventually shows fresh data, just not
  // on every click.
  // WhatsApp moved out of Settings into Operations (2026-09-13). Kept as a
  // real redirect rather than a redirecting page so the query string
  // (?status= on the message-history filter) is carried over for free and
  // old bookmarks/emailed links don't 404. Not `permanent` — a 308 is cached
  // by the browser indefinitely, which is a trap if the route ever moves
  // again.
  async redirects() {
    return [
      {
        source: "/dashboard/settings/whatsapp",
        destination: "/dashboard/whatsapp",
        permanent: false,
      },
      // Bulk Reminders folded into the WhatsApp module as its "Bulk Messages"
      // tab (2026-09 redesign) — same reasoning as the entry above: a real
      // redirect, not `permanent`, so the route can still move again later
      // without every browser having cached a 308 forever.
      {
        source: "/dashboard/communications",
        destination: "/dashboard/whatsapp?tab=bulk",
        permanent: false,
      },
    ];
  },
  experimental: {
    staleTimes: {
      dynamic: 120,
      static: 180,
    },
    // Default is 1MB. replaceMemberAvatar (features/members/actions.ts)
    // accepts a member's original photo — up to MAX_AVATAR_UPLOAD_BYTES
    // (5MB, core/storage/avatar-limits.ts) — as a Server Action argument, so
    // the framework-level cap has to clear that plus multipart/form-data's
    // own overhead (boundaries, part headers) before the app's own size
    // check ever runs.
    serverActions: {
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
