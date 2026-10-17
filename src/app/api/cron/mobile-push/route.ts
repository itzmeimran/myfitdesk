import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { drainMobilePush } from "@/core/notifications/mobile-push-worker";

export const maxDuration = 60;
export async function GET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.MOBILE_PUSH_ENABLED !== "true") return NextResponse.json({ enabled: false });
  try {
    const summary = await drainMobilePush(createServiceClient(), { accessToken: process.env.EXPO_ACCESS_TOKEN });
    return NextResponse.json(summary);
  } catch {
    return NextResponse.json({ error: "Notification delivery will retry shortly." }, { status: 503 });
  }
}
