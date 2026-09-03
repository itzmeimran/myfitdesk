import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Otherwise Turbopack walks up looking for a workspace root and stops at
  // C:\Users\user because a stray package-lock.json lives there — pinning
  // it here removes that warning on every `next dev`.
  turbopack: {
    root: path.join(__dirname),
  },
  // Every dashboard navigation is a fresh Server Component fetch today (see
  // CLAUDE.md's performance audit) — this lets the Router Cache reuse a
  // just-fetched page for a few seconds on back/forward or a repeat click,
  // instead of always refetching instantly, without adding a client data
  // library. `revalidatePath` after mutations still forces a fresh fetch
  // regardless of these windows, so mutated data never goes stale.
  experimental: {
    staleTimes: {
      dynamic: 20,
      static: 180,
    },
  },
};

export default nextConfig;
