// Renders the six Supabase Auth "Email Templates" as paste-ready HTML files
// under supabase/email-templates/. This is a plain JS mirror of the layout/
// escaping helpers in src/features/email/templates.ts (that file is TS with
// a `@/` path alias, so it can't be `import`ed directly from a bare .mjs
// script without a bundler) — if the shared email layout/branding in
// templates.ts ever changes, update the layout()/ctaButton() copies below
// to match, then re-run: `node scripts/generate-auth-email-templates.mjs`.
//
// Each output file already has Supabase's real Go-template variable
// ({{ .ConfirmationURL }} / {{ .Token }}) baked in — open the file, copy the
// whole thing, and paste into Supabase Dashboard -> Authentication -> Email
// Templates -> the matching template name (noted in each file's <title>).

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "email-templates");
mkdirSync(outDir, { recursive: true });

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ctaButton(label, url) {
  return `<a href="${url}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:12px 22px;margin-top:4px;border-radius:2px;">${escapeHtml(label)}</a>`;
}

function layout({ title, bodyHtml, previewText }) {
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(title)}</title></head>
  <body style="margin:0;padding:0;background:#f4f4f2;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(previewText)}</div>
    <div style="background:#f4f4f2;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e0;">
        <div style="padding:22px 28px;border-bottom:1px solid #e5e5e0;">
          <span style="font-size:17px;font-weight:800;letter-spacing:-0.02em;color:#111111;">MyFitDesk</span>
        </div>
        <div style="padding:28px;color:#222222;font-size:14px;line-height:1.6;">
          ${bodyHtml}
        </div>
        <div style="padding:18px 28px;border-top:1px solid #e5e5e0;color:#8a8a85;font-size:11.5px;line-height:1.6;">
          <p style="margin:0 0 4px;">MyFitDesk · <a href="https://myfitdesk.app" style="color:#8a8a85;">myfitdesk.app</a></p>
          <p style="margin:0;">This is an automated message. For questions, contact your gym directly.</p>
        </div>
      </div>
    </div>
  </body>
</html>`;
}

const templates = [
  {
    file: "confirm-signup.html",
    supabaseSlot: "Confirm signup",
    title: "Confirm your email",
    previewText: "Confirm your email to finish setting up MyFitDesk.",
    bodyHtml: `
      <p style="margin:0 0 14px;">Confirm your email address to finish setting up your MyFitDesk account.</p>
      <p style="margin:18px 0 0;">${ctaButton("Confirm email", "{{ .ConfirmationURL }}")}</p>`,
  },
  {
    file: "invite-user.html",
    supabaseSlot: "Invite user",
    title: "You've been invited to MyFitDesk",
    previewText: "You've been invited to join a gym on MyFitDesk.",
    bodyHtml: `
      <p style="margin:0 0 14px;">You've been invited to join a gym's team on MyFitDesk.</p>
      <p style="margin:18px 0 0;">${ctaButton("Accept invitation", "{{ .ConfirmationURL }}")}</p>
      <p style="margin:18px 0 0;color:#8a8a85;font-size:11.5px;">This link will ask you to set a password. It expires soon — if you weren't expecting this, you can ignore this email.</p>`,
  },
  {
    file: "magic-link.html",
    supabaseSlot: "Magic Link",
    title: "Your MyFitDesk sign-in link",
    previewText: "Use this link to sign in to MyFitDesk.",
    bodyHtml: `
      <p style="margin:0 0 14px;">Use the button below to sign in to MyFitDesk.</p>
      <p style="margin:18px 0 0;">${ctaButton("Sign in", "{{ .ConfirmationURL }}")}</p>
      <p style="margin:18px 0 0;color:#8a8a85;font-size:11.5px;">This link expires soon. If you didn't request it, you can ignore this email.</p>`,
  },
  {
    file: "reset-password.html",
    supabaseSlot: "Reset Password",
    title: "Reset your password",
    previewText: "Reset your MyFitDesk password.",
    bodyHtml: `
      <p style="margin:0 0 14px;">We received a request to reset your MyFitDesk password. If this wasn't you, you can ignore this email.</p>
      <p style="margin:18px 0 0;">${ctaButton("Reset password", "{{ .ConfirmationURL }}")}</p>
      <p style="margin:18px 0 0;color:#8a8a85;font-size:11.5px;">This link expires soon.</p>`,
  },
  {
    file: "change-email-address.html",
    supabaseSlot: "Change Email Address",
    title: "Confirm your new email",
    previewText: "Confirm your new email address for MyFitDesk.",
    bodyHtml: `
      <p style="margin:0 0 14px;">Confirm this email address to finish updating your MyFitDesk account's email.</p>
      <p style="margin:18px 0 0;">${ctaButton("Confirm new email", "{{ .ConfirmationURL }}")}</p>
      <p style="margin:18px 0 0;color:#8a8a85;font-size:11.5px;">This link expires soon. If you didn't request this change, contact your gym owner.</p>`,
  },
  {
    file: "reauthentication.html",
    supabaseSlot: "Reauthentication",
    title: "Your MyFitDesk confirmation code",
    previewText: "Your MyFitDesk confirmation code.",
    bodyHtml: `
      <p style="margin:0 0 14px;">Use this code to confirm it's really you:</p>
      <p style="margin:18px 0;font-size:28px;font-weight:800;letter-spacing:0.08em;color:#111111;">{{ .Token }}</p>
      <p style="margin:18px 0 0;color:#8a8a85;font-size:11.5px;">This code expires soon. If you didn't request it, you can ignore this email.</p>`,
  },
];

for (const t of templates) {
  const html = layout(t);
  writeFileSync(path.join(outDir, t.file), html, "utf8");
  console.log(`Wrote ${t.file}  ->  Supabase Dashboard -> Authentication -> Email Templates -> "${t.supabaseSlot}"`);
}
