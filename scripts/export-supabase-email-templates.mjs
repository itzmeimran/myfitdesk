/**
 * Regenerates the two Supabase Auth email templates from the single source
 * of truth in src/features/email/templates.ts, so the branded HTML pasted
 * into the Supabase dashboard can never silently drift from the templates
 * this app sends itself.
 *
 * Supabase Auth's "Confirm signup" / "Reset Password" emails are sent by
 * Supabase, not by this app's Nodemailer pipeline — there is no API to set
 * them, so the last step stays manual: open the dashboard and paste.
 *
 *   node --experimental-strip-types scripts/export-supabase-email-templates.mjs
 *
 * (Node 22.6+ — the templates module is TypeScript; the flag strips the
 * types at load time rather than adding a build step for one script.)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { emailVerificationReferenceTemplate, passwordResetReferenceTemplate } = await import(
  pathToFileURL(join(root, "src/features/email/templates.ts")).href
);

const outDir = join(root, "supabase/email-templates");
await mkdir(outDir, { recursive: true });

const files = [
  ["confirm-signup.html", emailVerificationReferenceTemplate()],
  ["reset-password.html", passwordResetReferenceTemplate()],
];

for (const [name, html] of files) {
  await writeFile(join(outDir, name), html, "utf8");
  console.log(`wrote supabase/email-templates/${name}`);
}
