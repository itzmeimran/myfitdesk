import { RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS } from "@/core/membership/status";
import type { ExpiryBoardMember } from "./board";

export const expirySections = [
  { id: "today", title: "Today · Expires today", empty: "Nobody expires today.", from: 0, to: 0 },
  { id: "expired", title: `Expired · Last ${RECENTLY_EXPIRED_DISPLAY_DAYS} days`, empty: "Nobody has lapsed recently.", from: -RECENTLY_EXPIRED_DISPLAY_DAYS, to: -1 },
  { id: "upcoming", title: `Expiring · Next ${UPCOMING_EXPIRY_WATCH_DAYS} days`, empty: "Nothing coming up.", from: 1, to: UPCOMING_EXPIRY_WATCH_DAYS },
] as const;

export type ExpirySectionConfig = (typeof expirySections)[number];
export const EXPIRY_PAGE_SIZE = 25;
export type ExpiryPage = { page: number; total: number; rows: ExpiryBoardMember[] };
