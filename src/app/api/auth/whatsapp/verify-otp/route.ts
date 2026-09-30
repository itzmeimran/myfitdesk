import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { z } from "zod";
import { toE164 } from "@/core/phone/normalize";
import { OTP_INVALID, verifyWhatsAppOtp } from "@/core/auth/whatsapp-otp";

const schema = z.object({
  phone: z.string().trim().min(5).max(32),
  otp: z.string().regex(/^\d{6}$/),
});

async function handlePOST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  const phone = parsed.success ? toE164(parsed.data.phone) : null;
  if (!parsed.success || !phone) return NextResponse.json({ error: OTP_INVALID }, { status: 400 });

  const ok = await verifyWhatsAppOtp(phone, parsed.data.otp);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: OTP_INVALID }, { status: 400 });
}

export const POST = withApiMonitoring(handlePOST);
