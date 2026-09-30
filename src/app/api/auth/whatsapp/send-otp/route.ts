import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { z } from "zod";
import { toE164 } from "@/core/phone/normalize";
import { issueWhatsAppOtp, OTP_REQUEST_ACCEPTED } from "@/core/auth/whatsapp-otp";

const schema = z.object({ phone: z.string().trim().min(5).max(32) });

async function handlePOST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  const phone = parsed.success ? toE164(parsed.data.phone) : null;
  if (!phone) return NextResponse.json({ error: "Enter a valid mobile number." }, { status: 400 });

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const outcome = await issueWhatsAppOtp(phone, forwarded ?? request.headers.get("x-real-ip") ?? "unknown");
  if (outcome === "rate_limited") {
    return NextResponse.json({ error: "Please wait before requesting another code." }, { status: 429 });
  }
  if (outcome === "unavailable") {
    return NextResponse.json(
      { error: "WhatsApp login is temporarily unavailable. Use email login or try again shortly." },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true, message: OTP_REQUEST_ACCEPTED });
}

export const POST = withApiMonitoring(handlePOST);
