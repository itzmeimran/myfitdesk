import "server-only";
import { serverEnv } from "@/core/config/server";

export type OwnerAppDestination = "dashboard" | "subscription" | "whatsapp_credits";

const DESTINATIONS: Record<OwnerAppDestination, string> = {
  dashboard: "/dashboard",
  subscription: "/dashboard/billing",
  whatsapp_credits: "/dashboard/whatsapp?tab=credits",
};

/**
 * One canonical HTTPS URL for both the Meta button and browser fallback.
 * Android/iOS may claim these paths at the OS level, but the URL remains a
 * normal web route on devices where the app is not installed.
 */
export function buildOwnerAppLink(destination: OwnerAppDestination): string | null {
  const base = serverEnv.MYFITDESK_APP_BASE_URL;
  if (!base) return null;
  return new URL(DESTINATIONS[destination], base.endsWith("/") ? base : `${base}/`).toString();
}

export function ownerAppPath(destination: OwnerAppDestination): string {
  return DESTINATIONS[destination];
}
