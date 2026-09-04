// Renders the six Supabase Auth "Email Templates" as paste-ready HTML files
// under supabase/email-templates/.
//
// This imports the real template functions from
// src/features/email/templates.ts rather than re-implementing the layout.
// It used to carry a hand-maintained plain-JS copy of layout()/ctaButton()/
// escapeHtml(), on the reasoning that a bare .mjs script can't import a TS
// file using the `@/` path alias — but templates.ts's only `@/` import is an
// `import type`, which Node's type stripping erases before resolution ever
// happens, so a direct import works. That copy was a standing source of
// drift: change the branding in templates.ts, forget the copy here, and the
// pasted Supabase templates silently keep the old design. There is now one
// definition of the layout.
//
// Run with `npm run templates:auth-email`, which passes the type-stripping
// flag Node needs to import the .ts file.
//
// Each output file has Supabase's real Go-template variable
// ({{ .ConfirmationURL }} / {{ .Token }}) baked in — open the file, copy the
// whole thing, and paste it into Supabase Dashboard -> Authentication ->
// Email Templates -> the matching slot printed below.

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  emailChangeReferenceTemplate,
  emailVerificationReferenceTemplate,
  inviteReferenceTemplate,
  magicLinkReferenceTemplate,
  passwordResetReferenceTemplate,
  reauthenticationReferenceTemplate,
} from "../src/features/email/templates.ts";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "email-templates");
mkdirSync(outDir, { recursive: true });

/** The app-side placeholders each reference template uses, mapped to the Go
 * template variable Supabase substitutes at send time. */
const SUBSTITUTIONS = [
  ["{{CONFIRMATION_URL}}", "{{ .ConfirmationURL }}"],
  ["{{RESET_URL}}", "{{ .ConfirmationURL }}"],
  ["{{TOKEN}}", "{{ .Token }}"],
];

const templates = [
  { file: "confirm-signup.html", supabaseSlot: "Confirm signup", render: emailVerificationReferenceTemplate },
  { file: "invite-user.html", supabaseSlot: "Invite user", render: inviteReferenceTemplate },
  { file: "magic-link.html", supabaseSlot: "Magic Link", render: magicLinkReferenceTemplate },
  { file: "reset-password.html", supabaseSlot: "Reset Password", render: passwordResetReferenceTemplate },
  { file: "change-email-address.html", supabaseSlot: "Change Email Address", render: emailChangeReferenceTemplate },
  { file: "reauthentication.html", supabaseSlot: "Reauthentication", render: reauthenticationReferenceTemplate },
];

for (const t of templates) {
  let html = t.render();
  for (const [from, to] of SUBSTITUTIONS) html = html.split(from).join(to);

  const leftover = html.match(/\{\{[A-Z_]+\}\}/);
  if (leftover) {
    throw new Error(`${t.file}: unsubstituted placeholder ${leftover[0]} — add it to SUBSTITUTIONS.`);
  }

  writeFileSync(path.join(outDir, t.file), html, "utf8");
  console.log(`Wrote ${t.file}  ->  Supabase Dashboard -> Authentication -> Email Templates -> "${t.supabaseSlot}"`);
}
