/**
 * P0.2 verification — proves role-based financial access at the *database*
 * level, not the UI level.
 *
 * Signs in as one user per role and calls PostgREST directly, exactly the
 * way someone bypassing the frontend would. Run it before and after
 * applying supabase/migrations/0019_financial_access.sql to see the
 * boundary actually move.
 *
 * Expected AFTER 0019 is applied:
 *   owner   — sees every payment on the branch
 *   staff   — sees only payments where recorded_by is their own user id
 *   trainer — sees none at all
 *
 * Usage:
 *   node scripts/verify-role-access.mjs <owner-email> <staff-email> <trainer-email>
 *
 * Needs SUPABASE_SECRET_KEY (admin API, to mint a session per user without
 * handling anyone's password) and the publishable key, both from .env.local.
 * On a TLS-intercepting machine set NODE_EXTRA_CA_CERTS first — see
 * CLAUDE.md's "Known gotchas".
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  readFileSync(join(root, ".env.local"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET = env.SUPABASE_SECRET_KEY;
const ANON = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!URL_ || !SECRET || !ANON) {
  console.error("Missing Supabase env vars in .env.local");
  process.exit(1);
}

/** A session for `email` via the admin API — no password is read or typed. */
async function tokenFor(email) {
  const link = await (
    await fetch(`${URL_}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "magiclink", email }),
    })
  ).json();
  if (!link.hashed_token) throw new Error(`no link for ${email}: ${JSON.stringify(link)}`);

  const session = await (
    await fetch(`${URL_}/auth/v1/verify`, {
      method: "POST",
      headers: { apikey: ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "magiclink", token_hash: link.hashed_token }),
    })
  ).json();
  if (!session.access_token) throw new Error(`no session for ${email}: ${JSON.stringify(session)}`);
  return { token: session.access_token, userId: session.user?.id };
}

async function asUser(token, path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  const text = await r.text();
  try {
    return { status: r.status, body: JSON.parse(text) };
  } catch {
    return { status: r.status, body: text };
  }
}

const [ownerEmail, staffEmail, trainerEmail] = process.argv.slice(2);
if (!ownerEmail) {
  console.error("Usage: node scripts/verify-role-access.mjs <owner-email> [staff-email] [trainer-email]");
  process.exit(1);
}

const rupees = (minor) => `₹${(minor / 100).toFixed(2)}`;

for (const [label, email] of [
  ["OWNER", ownerEmail],
  ["STAFF", staffEmail],
  ["TRAINER", trainerEmail],
]) {
  if (!email) continue;
  let session;
  try {
    session = await tokenFor(email);
  } catch (e) {
    console.log(`\n===== ${label} (${email}) =====\n  SKIPPED: ${e.message}`);
    continue;
  }

  console.log(`\n===== ${label} (${email}) =====`);

  const payments = await asUser(session.token, "payments?select=id,amount_minor,status,recorded_by,branch_id");
  const rows = Array.isArray(payments.body) ? payments.body : [];
  const mine = rows.filter((p) => p.recorded_by === session.userId).length;
  console.log(`  GET /payments      -> ${payments.status}, ${rows.length} rows, total ${rupees(rows.reduce((s, p) => s + (p.amount_minor || 0), 0))}`);
  console.log(`     of which recorded by this user: ${mine}`);
  if (label === "STAFF" && rows.length > mine) {
    console.log(`     ⚠ staff can still read ${rows.length - mine} payment(s) they did not record`);
    console.log(`       -> migration 0019_financial_access.sql has NOT been applied yet`);
  }
  if (label === "TRAINER" && rows.length > 0) {
    console.log(`     ⚠ trainer can read payments — expected 0`);
  }

  const members = await asUser(session.token, "members?select=id&deleted_at=is.null");
  console.log(`  GET /members       -> ${members.status}, ${Array.isArray(members.body) ? members.body.length : JSON.stringify(members.body)} rows`);

  const reads = await asUser(session.token, "notification_reads?select=notification_id,user_id");
  if (Array.isArray(reads.body)) {
    const foreign = reads.body.filter((r) => r.user_id !== session.userId).length;
    console.log(`  GET /notification_reads -> ${reads.status}, ${reads.body.length} rows, ${foreign} belonging to other users`);
    if (foreign > 0) console.log(`     ⚠ read state is leaking across users`);
  } else {
    console.log(`  GET /notification_reads -> ${reads.status} (table absent — migration 0018 not applied yet)`);
  }
}
console.log();
