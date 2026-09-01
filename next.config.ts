import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Otherwise Turbopack walks up looking for a workspace root and stops at
  // C:\Users\user because a stray package-lock.json lives there — pinning
  // it here removes that warning on every `next dev`.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
