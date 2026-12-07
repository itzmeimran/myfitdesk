import { RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS } from "@/core/membership/status";
import type { ExpiryBoardMember } from "./board";

export const expirySections = [
  { id: "today", title: "Expiring Today", empty: "Nobody expires today.", from: 0, to: 0 },
  { id: "upcoming", title: `Expiring in Next ${UPCOMING_EXPIRY_WATCH_DAYS} Days`, empty: "Nothing coming up.", from: 1, to: UPCOMING_EXPIRY_WATCH_DAYS },
  { id: "expired", title: `Expired in last ${RECENTLY_EXPIRED_DISPLAY_DAYS} Days`, empty: "Nobody has lapsed recently.", from: -RECENTLY_EXPIRED_DISPLAY_DAYS, to: -1 },
] as const;

export type ExpirySectionConfig = (typeof expirySections)[number];
export const EXPIRY_PAGE_SIZE = 25;
export type ExpiryPage = { page: number; total: number; rows: ExpiryBoardMember[] };
