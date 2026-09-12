/**
 * Plain data/types shared by the server-only badge query (`badges.ts`) and
 * the client-side realtime provider (`components/ReportBadgesProvider.tsx`)
 * — split into its own module with no directive so importing it from a
 * Client Component never pulls in `badges.ts`'s `server-only` import.
 */
import { REPORT_CATEGORIES, type ReportCategoryId } from "./catalog";

export type ReportCategoryBadgeMap = Record<ReportCategoryId, number>;

export const ZERO_REPORT_BADGES: ReportCategoryBadgeMap = Object.fromEntries(
  REPORT_CATEGORIES.map((c) => [c.id, 0]),
) as ReportCategoryBadgeMap;
