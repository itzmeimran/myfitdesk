/**
 * The R2 storage migration's compatibility layer — object-key validation,
 * public/private classification, the four rollout modes, and the pure
 * write/remove/read routing logic in src/core/storage/r2-router.ts.
 *
 * Run: `npm run test:r2-storage`
 *
 * All of this runs with no network access and no real AWS/R2 credentials.
 * `routedWrite`/`routedRemove`/`routedRead` (r2-router.ts) take every
 * storage operation as an injected async callback specifically so the
 * mode-selection logic — which bucket(s) a write goes to, which bucket a
 * read prefers, when a mirrored write's failure is surfaced rather than
 * silently swallowed — can be exercised with fake in-memory buckets
 * instead of a real S3 client. The one thing this suite does NOT cover is
 * the real AWS SDK calls themselves (PutObjectCommand/GetObjectCommand
 * against real R2) — those are thin, direct wrappers with no branching
 * logic of their own (uploadToR2Target/removeFromR2Target/
 * existsInR2Target/signR2TargetGetUrl), so there is nothing to unit test
 * there beyond what a real deployment run against the actual buckets
 * proves. See CLAUDE.md's "R2 storage migration" note for the full plan
 * this implements Phase 2/3 of.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
// Set once, before any import, so buildPublicR2Url's success path has a
// real base to compose against. r2-client.ts/r2-object-key.ts read this
// through @/core/config/server's module-load-time env parsing, so it can't
// be varied per test case within one process — the pure helpers
// (requirePublicUrlBase, composePublicR2Url) exist specifically so the
// "missing configuration" and "URL construction" cases can each be tested
// without touching env vars at all. See those tests below.
process.env.R2_PUBLIC_URL_BASE ??= "https://cdn.myfitdesk.app";
process.env.R2_ACCOUNT_ID ??= "00000000000000000000000000000000";
process.env.R2_ACCESS_KEY_ID ??= "legacy-test-access-key";
process.env.R2_SECRET_ACCESS_KEY ??= "legacy-test-secret-key";
process.env.R2_BUCKET_NAME ??= "legacy-test-bucket";
process.env.R2_PRIVATE_ACCESS_KEY_ID ??= "private-test-access-key";
process.env.R2_PRIVATE_SECRET_ACCESS_KEY ??= "private-test-secret-key";
process.env.R2_PRIVATE_BUCKET_NAME ??= "private-test-bucket";

import assert from "node:assert/strict";

const {
  normalizeR2RolloutMode,
  isR2TargetConfigComplete,
} = await import("@/core/storage/r2-client");
const {
  validateR2ObjectKey,
  classifyR2ObjectKey,
  buildPublicR2Url,
  requirePublicUrlBase,
  composePublicR2Url,
  assertObjectKeyBelongsToOrganization,
  assertPrivateObjectKeyAccess,
  PRIVATE_SIGNED_URL_TTL_SECONDS,
  InvalidR2ObjectKeyError,
  R2TenantMismatchError,
} = await import("@/core/storage/r2-object-key");
const { routedWrite, routedRemove, routedRead, signR2TargetGetUrl } = await import("@/core/storage/r2-router");
const { resolveStorageProvider } = await import("@/core/storage/r2-client");
const { getMemberAvatarUrl } = await import("@/core/storage/avatar-storage");
const { getMemberIdCardUrl } = await import("@/core/storage/id-card-storage");
const { getExpenseReceiptUrl } = await import("@/core/storage/expense-receipt-storage");
const { classifyLegacyObjectKey } = await import("./migrate-r2-bucket-split.mjs");

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

const ORG_A = "6ce631f0-bf7c-4e1b-9f70-0cdfdad66ff3";
const ORG_B = "8b59cea3-fbdd-4ba8-8184-bfd8de966164";

// ── Rollout mode normalization ─────────────────────────────────────────────

test("rollout mode defaults to legacy when unset", () => {
  assert.equal(normalizeR2RolloutMode(undefined), "legacy");
  assert.equal(normalizeR2RolloutMode(null), "legacy");
  assert.equal(normalizeR2RolloutMode(""), "legacy");
  assert.equal(normalizeR2RolloutMode("   "), "legacy");
});

test("rollout mode defaults to legacy for anything unrecognized", () => {
  assert.equal(normalizeR2RolloutMode("bogus"), "legacy");
  assert.equal(normalizeR2RolloutMode("Legacy2"), "legacy");
  assert.equal(normalizeR2RolloutMode("targett"), "legacy");
  assert.equal(normalizeR2RolloutMode("disabled"), "legacy");
});

test("rollout mode recognizes all four modes, case- and whitespace-insensitively", () => {
  assert.equal(normalizeR2RolloutMode("legacy"), "legacy");
  assert.equal(normalizeR2RolloutMode("MIRROR"), "mirror");
  assert.equal(normalizeR2RolloutMode("  prefer-target  "), "prefer-target");
  assert.equal(normalizeR2RolloutMode("Target"), "target");
});

// ── R2 target configuration completeness ───────────────────────────────────

test("a target is only configured when all four fields are present", () => {
  assert.equal(
    isR2TargetConfigComplete({
      accountId: "acc",
      accessKeyId: "key",
      secretAccessKey: "secret",
      bucket: "bucket",
    }),
    true,
  );
  assert.equal(isR2TargetConfigComplete({}), false);
  assert.equal(
    isR2TargetConfigComplete({ accountId: "acc", accessKeyId: "key", secretAccessKey: "secret" }),
    false,
    "missing bucket",
  );
  assert.equal(
    isR2TargetConfigComplete({ accountId: "acc", accessKeyId: "key", bucket: "bucket" }),
    false,
    "missing secret",
  );
  assert.equal(
    isR2TargetConfigComplete({ accountId: "acc", secretAccessKey: "secret", bucket: "bucket" }),
    false,
    "missing access key",
  );
  assert.equal(
    isR2TargetConfigComplete({ accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket" }),
    false,
    "missing account id",
  );
});

// ── Object key validation ───────────────────────────────────────────────────

const VALID_PUBLIC_KEY = `${ORG_A}/gym-logo.webp`;
const VALID_PRODUCT_KEY = `${ORG_A}/inventory/prod-1.webp`;
const VALID_AVATAR_KEY = `${ORG_A}/members/member-1.webp`;
const VALID_ID_CARD_KEY = `${ORG_A}/members/member-1/id-card.webp`;
const VALID_RECEIPT_KEY = `${ORG_A}/expenses/expense-1.webp`;
const VALID_INVENTORY_RECEIPT_KEY = `${ORG_A}/inventory-purchases/purchase-1.pdf`;
const ALL_ASSET_KEYS = [
  VALID_PUBLIC_KEY,
  VALID_PRODUCT_KEY,
  VALID_AVATAR_KEY,
  VALID_ID_CARD_KEY,
  VALID_RECEIPT_KEY,
];

test("a well-formed key from every real key builder passes validation", () => {
  for (const key of [VALID_PUBLIC_KEY, VALID_PRODUCT_KEY, VALID_AVATAR_KEY, VALID_RECEIPT_KEY]) {
    assert.doesNotThrow(() => validateR2ObjectKey(key), key);
  }
});

test("rejects an empty or non-string key", () => {
  assert.throws(() => validateR2ObjectKey(""), InvalidR2ObjectKeyError);
  assert.throws(() => validateR2ObjectKey(undefined), InvalidR2ObjectKeyError);
  assert.throws(() => validateR2ObjectKey(null), InvalidR2ObjectKeyError);
});

test("rejects an absolute URL — including a private-bucket key disguised as one", () => {
  for (const bad of [
    "https://cdn.myfitdesk.app/some/key.webp",
    "http://evil.example.com/x",
    `https://cdn.myfitdesk.app/${VALID_AVATAR_KEY}`,
    "//cdn.myfitdesk.app/x",
    "ftp://x/y",
  ]) {
    assert.throws(() => validateR2ObjectKey(bad), InvalidR2ObjectKeyError, bad);
  }
});

test("rejects a leading slash", () => {
  assert.throws(() => validateR2ObjectKey(`/${VALID_AVATAR_KEY}`), InvalidR2ObjectKeyError);
});

test("rejects a backslash (Windows path confusion)", () => {
  assert.throws(() => validateR2ObjectKey(`${ORG_A}\\members\\x.webp`), InvalidR2ObjectKeyError);
});

test("rejects path traversal and empty/dot segments", () => {
  for (const bad of [
    `${ORG_A}/../${ORG_B}/members/x.webp`,
    `${ORG_A}/members/../../../etc/passwd`,
    `${ORG_A}//members/x.webp`,
    `${ORG_A}/./members/x.webp`,
    `${ORG_A}/members/x.webp/`,
  ]) {
    assert.throws(() => validateR2ObjectKey(bad), InvalidR2ObjectKeyError, bad);
  }
});

test("rejects characters outside the safe key alphabet", () => {
  for (const bad of [
    `${ORG_A}/members/<script>.webp`,
    `${ORG_A}/members/x y.webp`,
    `${ORG_A}/members/x?y.webp`,
    `${ORG_A}/members/x#y.webp`,
  ]) {
    assert.throws(() => validateR2ObjectKey(bad), InvalidR2ObjectKeyError, bad);
  }
});

test("rejects a first segment that isn't a real UUID (unexpected tenant prefix)", () => {
  for (const bad of ["not-a-uuid/members/x.webp", "12345/gym-logo.webp", "admin/inventory/x.webp"]) {
    assert.throws(() => validateR2ObjectKey(bad), InvalidR2ObjectKeyError, bad);
  }
});

// ── Public/private classification ───────────────────────────────────────────

test("classifies gym logos and product images as public", () => {
  assert.equal(classifyR2ObjectKey(VALID_PUBLIC_KEY), "public");
  assert.equal(classifyR2ObjectKey(VALID_PRODUCT_KEY), "public");
});

test("classifies avatars, ID cards and receipts as private", () => {
  assert.equal(classifyR2ObjectKey(VALID_AVATAR_KEY), "private");
  assert.equal(classifyR2ObjectKey(VALID_ID_CARD_KEY), "private");
  assert.equal(classifyR2ObjectKey(`${ORG_A}/members/member-1/id-card.pdf`), "private");
  assert.equal(classifyR2ObjectKey(VALID_RECEIPT_KEY), "private");
  assert.equal(classifyR2ObjectKey(VALID_INVENTORY_RECEIPT_KEY), "private");
});

test("classifies an unrecognized domain segment as unknown, not public", () => {
  assert.equal(classifyR2ObjectKey(`${ORG_A}/something-else/x.webp`), "unknown");
});

test("migration routing matches application routing for every supported asset domain", () => {
  for (const key of [
    VALID_PUBLIC_KEY,
    VALID_PRODUCT_KEY,
    VALID_AVATAR_KEY,
    VALID_ID_CARD_KEY,
    VALID_RECEIPT_KEY,
    VALID_INVENTORY_RECEIPT_KEY,
  ]) {
    assert.equal(classifyLegacyObjectKey(key), classifyR2ObjectKey(key), key);
  }
});

test("migration refuses unknown and non-tenant-scoped object keys", () => {
  assert.equal(classifyLegacyObjectKey(`${ORG_A}/something-else/x.webp`), "unknown");
  assert.equal(classifyLegacyObjectKey("members/member-1.webp"), "unknown");
});

// ── Public URL resolution ───────────────────────────────────────────────────

test("composePublicR2Url joins base and key, stripping a trailing slash on the base", () => {
  assert.equal(
    composePublicR2Url("https://cdn.myfitdesk.app/", VALID_PUBLIC_KEY),
    `https://cdn.myfitdesk.app/${VALID_PUBLIC_KEY}`,
  );
  assert.equal(
    composePublicR2Url("https://cdn.myfitdesk.app///", VALID_PUBLIC_KEY),
    `https://cdn.myfitdesk.app/${VALID_PUBLIC_KEY}`,
  );
});

test("requirePublicUrlBase throws when the base is missing (missing configuration)", () => {
  assert.throws(() => requirePublicUrlBase(undefined));
  assert.throws(() => requirePublicUrlBase(null));
  assert.throws(() => requirePublicUrlBase(""));
});

test("requirePublicUrlBase returns a normalized base when set", () => {
  assert.equal(requirePublicUrlBase("https://cdn.myfitdesk.app/"), "https://cdn.myfitdesk.app");
});

test("buildPublicR2Url builds a real CDN URL for a public key", () => {
  assert.equal(buildPublicR2Url(VALID_PUBLIC_KEY), `https://cdn.myfitdesk.app/${VALID_PUBLIC_KEY}`);
  assert.equal(buildPublicR2Url(VALID_PRODUCT_KEY), `https://cdn.myfitdesk.app/${VALID_PRODUCT_KEY}`);
});

test(
  "buildPublicR2Url REFUSES to build a CDN URL for a private key — a member avatar, ID card " +
    "or expense receipt can never accidentally become https://cdn.myfitdesk.app/<private-key>",
  () => {
    for (const privateKey of [
      VALID_AVATAR_KEY,
      `${ORG_A}/members/member-1/id-card.webp`,
      VALID_RECEIPT_KEY,
    ]) {
      assert.throws(
        () => buildPublicR2Url(privateKey),
        InvalidR2ObjectKeyError,
        `expected buildPublicR2Url to refuse ${privateKey}`,
      );
      // And, concretely: the string a private key would have produced
      // never appears anywhere — there is no code path that emits it.
      try {
        buildPublicR2Url(privateKey);
        assert.fail("should have thrown");
      } catch (err) {
        assert.ok(
          !String(err.message).includes("https://cdn.myfitdesk.app/" + privateKey),
          "error message must not itself contain a working private CDN URL",
        );
      }
    }
  },
);

test("buildPublicR2Url refuses an unrecognized (non-public, non-private) key too", () => {
  assert.throws(() => buildPublicR2Url(`${ORG_A}/mystery/x.webp`), InvalidR2ObjectKeyError);
});

test("buildPublicR2Url refuses a malformed key before it ever reaches URL construction", () => {
  assert.throws(() => buildPublicR2Url(`https://evil.example.com/${VALID_PUBLIC_KEY}`));
});

// ── Tenant/organization authorization ───────────────────────────────────────

test("assertObjectKeyBelongsToOrganization accepts a key that matches the caller's org", () => {
  assert.doesNotThrow(() => assertObjectKeyBelongsToOrganization(VALID_AVATAR_KEY, ORG_A));
});

test("assertObjectKeyBelongsToOrganization denies cross-tenant access", () => {
  assert.throws(
    () => assertObjectKeyBelongsToOrganization(VALID_AVATAR_KEY, ORG_B),
    R2TenantMismatchError,
  );
  // The classic path-traversal attempt at cross-tenant access is caught
  // earlier, by validateR2ObjectKey itself (no ".." allowed at all).
  assert.throws(
    () => assertObjectKeyBelongsToOrganization(`${ORG_A}/../${ORG_B}/members/x.webp`, ORG_B),
  );
});

test("private signing guard accepts only a private key from the authorized organization", () => {
  assert.doesNotThrow(() => assertPrivateObjectKeyAccess(VALID_AVATAR_KEY, ORG_A));
  assert.throws(() => assertPrivateObjectKeyAccess(VALID_AVATAR_KEY, ORG_B), R2TenantMismatchError);
  assert.throws(() => assertPrivateObjectKeyAccess(VALID_PUBLIC_KEY, ORG_A), InvalidR2ObjectKeyError);
});

await testAsync("private URLs are signed with the shared 10-minute validity", async () => {
  assert.equal(PRIVATE_SIGNED_URL_TTL_SECONDS, 600);
  const signed = await signR2TargetGetUrl("private", VALID_AVATAR_KEY, PRIVATE_SIGNED_URL_TTL_SECONDS);
  const url = new URL(signed);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "600");
  assert.match(url.hostname, /\.r2\.cloudflarestorage\.com$/);
  assert.ok(!url.hostname.includes("cdn.myfitdesk.app"));
});

await testAsync("private URL resolvers refuse to sign another organization's object", async () => {
  const supabaseNotNeeded = {};
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    assert.equal(await getMemberAvatarUrl(supabaseNotNeeded, ORG_B, VALID_AVATAR_KEY), null);
    assert.equal(
      await getMemberIdCardUrl(supabaseNotNeeded, ORG_B, `${ORG_A}/members/member-1/id-card.webp`),
      null,
    );
    assert.equal(await getExpenseReceiptUrl(supabaseNotNeeded, ORG_B, VALID_RECEIPT_KEY), null);
  } finally {
    console.error = originalConsoleError;
  }
});

// ── resolveStorageProvider: Supabase compatibility is untouched ────────────

test("resolveStorageProvider still falls back to Supabase whenever R2 isn't ready, regardless of AVATAR_STORAGE_PROVIDER default", () => {
  assert.equal(resolveStorageProvider(false), "supabase");
});

test("resolveStorageProvider still picks R2 once it's ready (auto default)", () => {
  assert.equal(resolveStorageProvider(true), "r2");
});

// ── routedWrite: rollout-mode dispatch ──────────────────────────────────────

function writeCounters() {
  const calls = { legacy: 0, target: 0 };
  return {
    calls,
    legacyWrite: async () => {
      calls.legacy += 1;
      return { error: null };
    },
    targetWrite: async () => {
      calls.target += 1;
      return { error: null };
    },
  };
}

await testAsync("legacy mode writes ONLY the legacy bucket", async () => {
  const { calls, legacyWrite, targetWrite } = writeCounters();
  const result = await routedWrite("legacy", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
    legacyWrite,
    targetWrite,
  });
  assert.equal(calls.legacy, 1);
  assert.equal(calls.target, 0, "target bucket must never be touched in legacy mode");
  assert.equal(result.error, null);
  assert.equal(result.mirrorError, undefined);
});

await testAsync("target mode writes ONLY the new bucket", async () => {
  const { calls, legacyWrite, targetWrite } = writeCounters();
  const results = await Promise.all(
    ALL_ASSET_KEYS.map((key) =>
      routedWrite("target", key, Buffer.from("x"), "image/webp", { legacyWrite, targetWrite }),
    ),
  );
  assert.equal(calls.legacy, 0, "legacy bucket must never be touched in target mode");
  assert.equal(calls.target, ALL_ASSET_KEYS.length);
  assert.ok(results.every((result) => result.error === null));
});

await testAsync("mirror mode writes BOTH buckets, legacy is authoritative for the returned error", async () => {
  const { calls, legacyWrite, targetWrite } = writeCounters();
  const result = await routedWrite("mirror", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
    legacyWrite,
    targetWrite,
  });
  assert.equal(calls.legacy, 1);
  assert.equal(calls.target, 1);
  assert.equal(result.error, null);
  assert.equal(result.mirrorError, null);
});

await testAsync("prefer-target mode ALSO mirrors writes (same write shape as mirror)", async () => {
  const { calls, legacyWrite, targetWrite } = writeCounters();
  await routedWrite("prefer-target", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
    legacyWrite,
    targetWrite,
  });
  assert.equal(calls.legacy, 1);
  assert.equal(calls.target, 1);
});

await testAsync(
  "a failing mirrored write is surfaced as mirrorError, never thrown, never silently swallowed",
  async () => {
    let targetCalled = false;
    const result = await routedWrite("mirror", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
      legacyWrite: async () => ({ error: null }),
      targetWrite: async () => {
        targetCalled = true;
        return { error: "private bucket is not configured" };
      },
    });
    assert.equal(targetCalled, true);
    assert.equal(result.error, null, "legacy write succeeding must still report overall success");
    assert.equal(result.mirrorError, "private bucket is not configured");
  },
);

await testAsync(
  "a mirrored write that THROWS (not just returns an error) is still caught and reported, not thrown",
  async () => {
    const result = await routedWrite("mirror", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
      legacyWrite: async () => ({ error: null }),
      targetWrite: async () => {
        throw new Error("network blew up");
      },
    });
    assert.equal(result.error, null);
    assert.equal(result.mirrorError, "network blew up");
  },
);

await testAsync("the legacy write's error is authoritative even when the mirrored write succeeds", async () => {
  const result = await routedWrite("mirror", VALID_AVATAR_KEY, Buffer.from("x"), "image/webp", {
    legacyWrite: async () => ({ error: "legacy bucket rejected the upload" }),
    targetWrite: async () => ({ error: null }),
  });
  assert.equal(result.error, "legacy bucket rejected the upload");
  assert.equal(result.mirrorError, null);
});

// ── routedRemove: rollout-mode dispatch ─────────────────────────────────────

function removeCounters() {
  const calls = { legacy: 0, target: 0 };
  return {
    calls,
    legacyRemove: async () => {
      calls.legacy += 1;
    },
    targetRemove: async () => {
      calls.target += 1;
    },
  };
}

await testAsync("legacy mode removes ONLY from the legacy bucket", async () => {
  const { calls, legacyRemove, targetRemove } = removeCounters();
  await routedRemove("legacy", VALID_AVATAR_KEY, { legacyRemove, targetRemove });
  assert.equal(calls.legacy, 1);
  assert.equal(calls.target, 0);
});

await testAsync("target mode removes ONLY from the new bucket", async () => {
  const { calls, legacyRemove, targetRemove } = removeCounters();
  await routedRemove("target", VALID_AVATAR_KEY, { legacyRemove, targetRemove });
  assert.equal(calls.legacy, 0);
  assert.equal(calls.target, 1);
});

await testAsync("mirror and prefer-target both remove from BOTH buckets", async () => {
  for (const mode of ["mirror", "prefer-target"]) {
    const { calls, legacyRemove, targetRemove } = removeCounters();
    await routedRemove(mode, VALID_AVATAR_KEY, { legacyRemove, targetRemove });
    assert.equal(calls.legacy, 1, mode);
    assert.equal(calls.target, 1, mode);
  }
});

await testAsync("a failing mirrored remove is reported as mirrorError, not thrown", async () => {
  const result = await routedRemove("mirror", VALID_AVATAR_KEY, {
    legacyRemove: async () => {},
    targetRemove: async () => {
      throw new Error("object not found in target bucket");
    },
  });
  assert.equal(result.error, null);
  assert.equal(result.mirrorError, "object not found in target bucket");
});

// ── routedRead: rollout-mode dispatch, legacy fallback, observability ──────

function readCounters(targetHasIt) {
  const calls = { legacyRead: 0, targetRead: 0, targetExists: 0 };
  return {
    calls,
    deps: {
      legacyRead: async () => {
        calls.legacyRead += 1;
        return "legacy-url";
      },
      targetRead: async () => {
        calls.targetRead += 1;
        return "target-url";
      },
      targetExists: async () => {
        calls.targetExists += 1;
        return targetHasIt;
      },
      targetConfigured: true,
    },
  };
}

await testAsync("legacy mode reads ONLY from the legacy bucket", async () => {
  const { calls, deps } = readCounters(true);
  const result = await routedRead("legacy", VALID_AVATAR_KEY, deps);
  assert.equal(calls.legacyRead, 1);
  assert.equal(calls.targetRead, 0);
  assert.equal(calls.targetExists, 0, "legacy mode must never even check the target bucket");
  assert.equal(result.result, "legacy-url");
  assert.equal(result.source, "legacy");
  assert.equal(result.fellBack, false);
});

await testAsync("mirror mode STILL reads from the legacy bucket (writes are mirrored, reads are not)", async () => {
  const { calls, deps } = readCounters(true);
  const result = await routedRead("mirror", VALID_AVATAR_KEY, deps);
  assert.equal(calls.legacyRead, 1);
  assert.equal(calls.targetRead, 0);
  assert.equal(result.source, "legacy");
});

await testAsync("target mode reads ONLY from the new bucket", async () => {
  const { calls, deps } = readCounters(true);
  const results = await Promise.all(ALL_ASSET_KEYS.map((key) => routedRead("target", key, deps)));
  assert.equal(calls.legacyRead, 0);
  assert.equal(calls.targetRead, ALL_ASSET_KEYS.length);
  assert.equal(calls.targetExists, 0, "target mode is unconditional, it never needs an existence check");
  assert.ok(results.every((result) => result.source === "target"));
  assert.ok(results.every((result) => result.fellBack === false));
});

await testAsync("prefer-target reads the new bucket first when the object is there", async () => {
  const { calls, deps } = readCounters(true);
  const result = await routedRead("prefer-target", VALID_AVATAR_KEY, deps);
  assert.equal(calls.targetExists, 1);
  assert.equal(calls.targetRead, 1);
  assert.equal(calls.legacyRead, 0, "must not read legacy once the target bucket has the object");
  assert.equal(result.source, "target");
  assert.equal(result.fellBack, false);
  assert.equal(result.result, "target-url");
});

await testAsync(
  "prefer-target falls back to legacy, OBSERVABLY (fellBack: true), when the object isn't in the target bucket yet",
  async () => {
    const { calls, deps } = readCounters(false);
    const result = await routedRead("prefer-target", VALID_AVATAR_KEY, deps);
    assert.equal(calls.targetExists, 1);
    assert.equal(calls.targetRead, 0, "must not read a target object that doesn't exist");
    assert.equal(calls.legacyRead, 1);
    assert.equal(result.source, "legacy");
    assert.equal(result.fellBack, true);
    assert.equal(result.result, "legacy-url");
  },
);

await testAsync(
  "prefer-target degrades to legacy WITHOUT even checking existence when the target bucket isn't configured (missing configuration)",
  async () => {
    const { calls, deps } = readCounters(true);
    deps.targetConfigured = false;
    const result = await routedRead("prefer-target", VALID_AVATAR_KEY, deps);
    assert.equal(calls.targetExists, 0, "must not probe an unconfigured bucket");
    assert.equal(calls.targetRead, 0);
    assert.equal(calls.legacyRead, 1);
    assert.equal(result.source, "legacy");
    assert.equal(result.fellBack, true);
  },
);

// ── End-to-end-ish: a public and a private domain through every mode ───────
// Simulates what gym-logo-storage.ts / avatar-storage.ts actually do: pick
// a target ("public" for a logo, "private" for an avatar), route the read
// through routedRead, and resolve the result the same way the real domain
// modules do (buildPublicR2Url for a public domain, a stand-in signed-URL
// shape for a private one) — without ever letting a private key reach the
// public resolver.

await testAsync("a public-domain read never calls the private signer, and vice versa", async () => {
  let publicSignerCalls = 0;
  let privateSignerCalls = 0;

  async function resolveDisplayUrl(domain, key, mode, targetHasIt) {
    return routedRead(mode, key, {
      legacyRead: async () => "legacy-signed-url",
      targetRead: async () => {
        if (domain === "public") {
          publicSignerCalls += 1;
          return buildPublicR2Url(key);
        }
        privateSignerCalls += 1;
        return "private-signed-url";
      },
      targetExists: async () => targetHasIt,
      targetConfigured: true,
    });
  }

  const publicResult = await resolveDisplayUrl("public", VALID_PUBLIC_KEY, "target", true);
  assert.equal(publicResult.result, `https://cdn.myfitdesk.app/${VALID_PUBLIC_KEY}`);
  assert.equal(publicSignerCalls, 1);
  assert.equal(privateSignerCalls, 0);

  const privateResult = await resolveDisplayUrl("private", VALID_AVATAR_KEY, "target", true);
  assert.equal(privateResult.result, "private-signed-url");
  assert.equal(privateSignerCalls, 1);
  assert.equal(publicSignerCalls, 1, "must not have incremented from the private read");
});

// ── Report ───────────────────────────────────────────────────────────────

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`\n✗ ${name}\n  ${error.stack ?? error.message}`);
  }
  console.error(`\n${passed}/${passed + failures.length} r2-storage tests passed`);
  process.exit(1);
}
console.log(`\n${passed}/${passed} r2-storage tests passed`);
