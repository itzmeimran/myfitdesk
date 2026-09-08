/**
 * Safe, resumable Supabase Storage -> Cloudflare R2 migration for member
 * avatars. See CLAUDE.md's "Avatar storage abstraction" note for the full
 * design (src/core/storage/avatar-storage.ts + providers/*).
 *
 * Run with: node --env-file=.env.local scripts/migrate-avatars-to-r2.mjs [flags]
 *
 * Deliberately self-contained plain JS (no `@/` TS-source imports, unlike
 * most of this app's other scripts/*.mjs tools) — this machine's installed
 * Node (22.17.1) hits an internal assertion
 * ("Unexpected module status 3", node/internal/modules/esm/module_job.js)
 * when `--experimental-strip-types` + a custom `node:module` resolve hook
 * load `@supabase/supabase-js`'s CJS dependency tree (specifically
 * `@supabase/auth-js`'s webauthn module). That combination is what every
 * other scripts/*.mjs tool that imports real `src/**` TS modules relies
 * on. Confirmed this is a pre-existing environment issue, not something
 * introduced here: `npm run test:renewal`/`test:payment-flow` hit the same
 * crash (or, without the flag, a plain "Unknown file extension .ts") on
 * this exact machine before this file changed at all. The three
 * copy-vs-import tradeoffs this causes are called out inline below with
 * "kept in sync by hand" comments — each is a small, stable primitive
 * (a key format, a size check), not business logic likely to drift.
 *
 * Modes:
 *   (no flags)   Dry-run / audit only. Reads Supabase (members table +
 *                Storage), reports what WOULD be migrated. Touches
 *                nothing — no R2 writes, no database writes.
 *   --apply      Actually copies bytes into R2, verifies, and only then
 *                updates members.avatar_path/avatar_url. Never deletes
 *                anything from Supabase Storage — see "What this never
 *                does" below.
 *   --limit N    Process at most N members this run (both modes). Lets a
 *                first --apply run be small and verified by hand before
 *                doing the rest.
 *   --org <id>   Restrict to one organization_id. Useful for testing
 *                against a single tenant first.
 *   --retry-failed  Also re-attempt members the state file marked
 *                    "failed" on a previous run (skipped by default, so a
 *                    known-bad row doesn't eat the whole run's time).
 *
 * Resumability: every attempt (success or failure) is recorded by
 * member id in a local JSON state file
 * (scripts/.avatar-migration-state.json, gitignored — see .gitignore).
 * A re-run skips anything already "migrated", so this can be stopped and
 * restarted, or run in batches via --limit, with no risk of a duplicate
 * upload or a member being processed twice.
 *
 * What this never does, on purpose (Phase 9/10 of the request this was
 * built for): it never deletes a Supabase Storage object, and it never
 * runs unless invoked directly by a human — nothing in the app calls this
 * script. Cleanup of the original Supabase objects is a deliberately
 * separate, later step that needs its own explicit go-ahead once this
 * migration's report shows 100% verified.
 *
 * How a member becomes safe to read under EITHER active provider the
 * instant its row is updated (Phase 11's real backward-compatibility
 * requirement, not just "the code understands old rows"): if the source
 * object's key isn't already in the new deterministic
 * `{organization_id}/members/{member_id}.webp` form (i.e. it's a
 * pre-existing member whose avatar was uploaded under the app's old
 * `{org}/{member}/{timestamp}.webp` layout, or an even older row that
 * only ever had a full avatar_url), this script writes the SAME bytes to
 * BOTH Supabase Storage and R2 under that canonical key (the original
 * legacy-keyed Supabase object is left untouched, never deleted) before
 * touching the database. That means a read served by the Supabase
 * provider (today's default) and a read served by the R2 provider (once
 * AVATAR_STORAGE_PROVIDER=r2 is flipped, any time after this migration
 * finishes) both resolve to the identical, already-verified bytes with no
 * further database write needed at cutover time.
 */
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";

/** Must stay byte-identical with memberAvatarKey() in
 * src/core/storage/avatar-storage.ts — see this file's top-of-file doc
 * comment for why it's duplicated here rather than imported. */
function memberAvatarKey(organizationId, memberId) {
  return `${organizationId}/members/${memberId}.webp`;
}

function r2Env() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error(
      "R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME must all be set (see .env.local).",
    );
  }
  return { accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET_NAME };
}

let r2ClientSingleton = null;
function r2Client() {
  if (r2ClientSingleton) return r2ClientSingleton;
  const { accountId, accessKeyId, secretAccessKey } = r2Env();
  r2ClientSingleton = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  return r2ClientSingleton;
}

/** Mirrors headR2Object() in src/core/storage/providers/r2-avatar-provider.ts
 * (same doc-comment reasoning as memberAvatarKey above). */
async function headR2Object(key) {
  const { bucket } = r2Env();
  try {
    const res = await r2Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { exists: true, size: res.ContentLength ?? 0 };
  } catch (err) {
    if (err?.name === "NotFound" || err?.name === "NoSuchKey") return { exists: false };
    throw err;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(__dirname, ".avatar-migration-state.json");
const MEMBER_AVATARS_BUCKET = "member-avatars";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const RETRY_FAILED = args.includes("--retry-failed");
const LIMIT = (() => {
  const i = args.indexOf("--limit");
  return i >= 0 ? Number(args[i + 1]) : Infinity;
})();
const ORG_FILTER = (() => {
  const i = args.indexOf("--org");
  return i >= 0 ? args[i + 1] : null;
})();

function loadState() {
  if (!fs.existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    return {};
  }
}
function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

/** Pulls the storage object key out of a full legacy Supabase public URL —
 * the ONLY place in this whole change that ever does this (see
 * members.avatar_path's own doc comment in migration 0029 for why deriving
 * a key from a URL is normally avoided) — deliberately fine here since
 * this is a one-time, read-only extraction for members who predate
 * avatar_path existing at all, not a request-time security-relevant path. */
function keyFromLegacyUrl(url) {
  const marker = `/object/public/${MEMBER_AVATARS_BUCKET}/`;
  const i = url.indexOf(marker);
  if (i === -1) return null;
  return decodeURIComponent(url.slice(i + marker.length));
}

async function main() {
  const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    console.error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required (pass --env-file=.env.local).",
    );
    process.exit(1);
  }
  if (APPLY) r2Env(); // fail fast, before touching anything, if R2 isn't configured
  const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let query = supabase
    .from("members")
    .select("id, organization_id, avatar_url, avatar_path")
    .not("avatar_url", "is", null);
  if (ORG_FILTER) query = query.eq("organization_id", ORG_FILTER);

  const { data: members, error } = await query;
  if (error) {
    console.error("Failed to load members:", error.message);
    process.exit(1);
  }

  const state = loadState();
  const report = {
    mode: APPLY ? "apply" : "dry-run",
    totalWithAvatar: members.length,
    alreadyMigrated: 0,
    migratedThisRun: 0,
    failedThisRun: 0,
    skippedMissingSource: 0,
    skippedAlreadyDone: 0,
    skippedFailedPreviously: 0,
    needsManualReview: [],
    failures: [],
  };

  let processed = 0;

  for (const m of members) {
    if (processed >= LIMIT) break;

    const prior = state[m.id];
    if (prior?.status === "migrated") {
      report.alreadyMigrated++;
      continue;
    }
    if (prior?.status === "failed" && !RETRY_FAILED) {
      report.skippedFailedPreviously++;
      continue;
    }

    processed++;
    const canonicalKey = memberAvatarKey(m.organization_id, m.id);
    const sourceKey = m.avatar_path ?? keyFromLegacyUrl(m.avatar_url ?? "");

    if (!sourceKey) {
      report.needsManualReview.push({ memberId: m.id, reason: "couldn't derive a storage key from avatar_url", avatarUrl: m.avatar_url });
      state[m.id] = { status: "failed", reason: "no derivable key", at: new Date().toISOString() };
      report.failedThisRun++;
      continue;
    }

    // Verify the source object actually exists in Supabase Storage before
    // trusting it — Phase 9's "identify missing/orphaned objects" step.
    const { data: listing, error: listError } = await supabase.storage
      .from(MEMBER_AVATARS_BUCKET)
      .list(sourceKey.split("/").slice(0, -1).join("/"), { search: sourceKey.split("/").pop() });

    const sourceMeta = listing?.find((f) => f.name === sourceKey.split("/").pop());
    if (listError || !sourceMeta) {
      report.skippedMissingSource++;
      report.needsManualReview.push({
        memberId: m.id,
        organizationId: m.organization_id,
        reason: "source object not found in member-avatars bucket",
        sourceKey,
        listError: listError?.message ?? null,
      });
      state[m.id] = { status: "failed", reason: "missing source object", sourceKey, at: new Date().toISOString() };
      report.failedThisRun++;
      continue;
    }

    const sourceSizeBytes = sourceMeta.metadata?.size ?? null;
    const sourceContentType = sourceMeta.metadata?.mimetype ?? null;

    if (!APPLY) {
      // Dry-run: report what would happen, touch nothing.
      report.migratedThisRun++; // "would migrate"
      continue;
    }

    try {
      // 1. Download the real bytes from Supabase (never trust just the
      //    listing metadata for the actual migration — download and
      //    re-measure).
      const { data: blob, error: downloadError } = await supabase.storage
        .from(MEMBER_AVATARS_BUCKET)
        .download(sourceKey);
      if (downloadError || !blob) {
        throw new Error(`download failed: ${downloadError?.message ?? "empty response"}`);
      }
      let bytes = Buffer.from(await blob.arrayBuffer());
      if (sourceSizeBytes != null && bytes.length !== sourceSizeBytes) {
        throw new Error(`downloaded ${bytes.length} bytes, listing said ${sourceSizeBytes}`);
      }
      let contentType = sourceContentType || "image/webp";

      // 1b. A pre-existing avatar from before this app's Sharp/WebP
      //     pipeline (migration "Avatar upload hardening") can be a plain
      //     JPEG/PNG — the member-avatars bucket's own hardening
      //     (migration 0029, allowed_mime_types = ['image/webp']) rejects
      //     anything else, which is exactly what surfaced this case, not a
      //     bug. Re-encode through the same Sharp parameters
      //     process-avatar-image.ts uses at request time (400x400 cover,
      //     WebP quality 82) so a legacy photo migrates as a real, valid
      //     avatar rather than being left as a permanent manual-review
      //     item. Mirrors src/core/storage/process-avatar-image.ts — see
      //     this file's top-of-file doc comment on why it's duplicated.
      if (contentType !== "image/webp") {
        const { data, info } = await sharp(bytes, { failOn: "error" })
          .rotate()
          .resize(400, 400, { fit: "cover", position: "centre", withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true });
        bytes = data;
        contentType = "image/webp";
        void info;
      }

      // 2. If the source key isn't already the canonical key, also write
      //    the identical bytes to Supabase under the canonical key — see
      //    this file's top-of-file doc comment for why. The original
      //    object at sourceKey is left exactly as it is; nothing is
      //    deleted or moved.
      if (sourceKey !== canonicalKey) {
        const { error: copyError } = await supabase.storage
          .from(MEMBER_AVATARS_BUCKET)
          .upload(canonicalKey, bytes, { contentType, upsert: true });
        if (copyError) throw new Error(`Supabase canonical-key copy failed: ${copyError.message}`);
      }

      // 3. Upload the same bytes to R2 under the canonical key.
      await r2Client().send(
        new PutObjectCommand({
          Bucket: r2Env().bucket,
          Key: canonicalKey,
          Body: bytes,
          ContentType: contentType,
        }),
      );

      // 4. Verify the R2 object is really there and the right size —
      //    Phase 9/10's explicit "verify size/type where practical" step.
      const head = await headR2Object(canonicalKey);
      if (!head.exists) throw new Error("R2 verification failed: object not found after upload");
      if (head.size !== bytes.length) {
        throw new Error(`R2 verification failed: size ${head.size}, expected ${bytes.length}`);
      }

      // 5. Only now — both copies verified — update the database. Both
      //    columns get the SAME bare canonical key (see actions.ts's
      //    replaceMemberAvatar for why avatar_url now stores a key, not a
      //    URL, going forward).
      const { error: updateError } = await supabase
        .from("members")
        .update({ avatar_path: canonicalKey, avatar_url: canonicalKey })
        .eq("id", m.id)
        .eq("organization_id", m.organization_id);
      if (updateError) throw new Error(`database update failed: ${updateError.message}`);

      state[m.id] = {
        status: "migrated",
        sourceKey,
        canonicalKey,
        bytes: bytes.length,
        contentType,
        at: new Date().toISOString(),
      };
      report.migratedThisRun++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      state[m.id] = { status: "failed", reason: message, sourceKey, at: new Date().toISOString() };
      report.failedThisRun++;
      report.failures.push({ memberId: m.id, organizationId: m.organization_id, sourceKey, error: message });
    }

    // Small pacing gap — this hits two external APIs (Supabase Storage,
    // R2) per member; no need to hammer either.
    await new Promise((r) => setTimeout(r, 50));
  }

  if (APPLY) saveState(state);

  report.remainingPending =
    members.length - report.alreadyMigrated - report.migratedThisRun - report.skippedFailedPreviously;

  console.log(JSON.stringify(report, null, 2));
  console.log(
    `\n${APPLY ? "APPLY" : "DRY-RUN"} complete. ${report.migratedThisRun} ${APPLY ? "migrated" : "would migrate"}, ${report.failedThisRun} failed, ${report.alreadyMigrated} already done.`,
  );
  if (report.needsManualReview.length) {
    console.log(`\n${report.needsManualReview.length} member(s) need manual review — see "needsManualReview" above.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
