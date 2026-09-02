import "server-only";
import nodemailer from "nodemailer";
import { serverEnv } from "@/core/config/server";

let cachedTransporter: nodemailer.Transporter | null = null;

/** Whether the Resend SMTP env vars are set — check this before calling
 * getTransporter() anywhere a missing config should degrade gracefully
 * instead of throwing (getTransporter() itself still throws, for callers
 * that have no sensible fallback and want the error to surface). */
export function isEmailConfigured(): boolean {
  return Boolean(serverEnv.RESEND_SMTP_HOST && serverEnv.RESEND_SMTP_USER && serverEnv.RESEND_SMTP_PASSWORD);
}

/**
 * One Nodemailer transporter for the process's lifetime, created lazily on
 * first use — Nodemailer's own guidance is to reuse a transporter rather
 * than open a new SMTP connection per email. On Vercel, a warm serverless
 * instance keeps this module-level singleton alive between invocations
 * (same pattern as every other module-level singleton in this app); a
 * cold start just creates a fresh one.
 *
 * Resend is used purely as the SMTP relay here — Nodemailer builds and
 * sends the actual message, never Resend's own SDK/REST API.
 */
export function getTransporter(): nodemailer.Transporter {
  if (cachedTransporter) return cachedTransporter;

  if (!serverEnv.RESEND_SMTP_HOST || !serverEnv.RESEND_SMTP_USER || !serverEnv.RESEND_SMTP_PASSWORD) {
    throw new Error("Email isn't configured on this server yet.");
  }

  const port = serverEnv.RESEND_SMTP_PORT ?? 465;

  cachedTransporter = nodemailer.createTransport({
    host: serverEnv.RESEND_SMTP_HOST,
    port,
    // 465 is implicit TLS; every other Resend-documented port (587, 2465,
    // 2587) is STARTTLS, where `secure` must be false and Nodemailer
    // upgrades the connection itself.
    secure: port === 465,
    auth: {
      user: serverEnv.RESEND_SMTP_USER,
      pass: serverEnv.RESEND_SMTP_PASSWORD,
    },
  });

  return cachedTransporter;
}
