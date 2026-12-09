"use client";

import { useState } from "react";

export function AccountAvatar({ revision, initials, size = 40 }: {
  revision?: string | null; initials: string; size?: number;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size };
  if (revision && revision !== failed) {
    return <img alt="Profile picture" src={`/api/account-photo?v=${encodeURIComponent(revision)}`}
      style={style} className="shrink-0 rounded-full object-cover" onError={() => setFailed(revision)} />;
  }
  return <span style={style} className="flex shrink-0 items-center justify-center bg-hi text-xs font-bold text-ink">{initials}</span>;
}
