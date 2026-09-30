/**
 * Copy the legacy mixed R2 bucket into the public/private target buckets.
 *
 * Safety properties:
 * - dry-run by default
 * - copies only known, tenant-scoped key shapes
 * - never deletes or renames a source object
 * - never overwrites an existing destination object
 * - reports size conflicts for manual review
 * - --verify downloads both copies and compares SHA-256 hashes
 *
 * Commands:
 *   npm run migrate:r2-split
 *   npm run migrate:r2-split:apply
 *   npm run migrate:r2-split:verify
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function classifyLegacyObjectKey(key) {
  const segments = key.split("/");
  if (!UUID_RE.test(segments[0] ?? "")) return "unknown";
  if (segments.length < 2 || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return "unknown";
  }

  const domain = segments[1];
  if (domain === "gym-logo.webp" && segments.length === 2) return "public";
  if (domain === "inventory" && segments.length >= 3) return "public";
  if (
    (domain === "members" || domain === "expenses" || domain === "inventory-purchases") &&
    segments.length >= 3
  ) {
    return "private";
  }
  return "unknown";
}

function usage() {
  return `R2 public/private bucket migration

Dry-run (default):
  npm run migrate:r2-split

Copy missing objects without overwriting anything:
  npm run migrate:r2-split:apply

Byte-verify every classified source/destination pair:
  npm run migrate:r2-split:verify

Limit any mode to one organization:
  node --env-file=.env.local scripts/migrate-r2-bucket-split.mjs --organization=<organization-uuid>

Required .env.local variables:
  R2_ACCOUNT_ID
  R2_ACCESS_KEY_ID
  R2_SECRET_ACCESS_KEY
  R2_BUCKET_NAME
  R2_PUBLIC_ACCESS_KEY_ID
  R2_PUBLIC_SECRET_ACCESS_KEY
  R2_PUBLIC_BUCKET_NAME
  R2_PRIVATE_ACCESS_KEY_ID
  R2_PRIVATE_SECRET_ACCESS_KEY
  R2_PRIVATE_BUCKET_NAME`;
}

function parseArgs(args) {
  let mode = "dry-run";
  let organizationId = null;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") return { help: true, mode, organizationId };
    if (arg === "--apply") {
      if (mode !== "dry-run") throw new Error("Use only one of --apply or --verify.");
      mode = "apply";
      continue;
    }
    if (arg === "--verify") {
      if (mode !== "dry-run") throw new Error("Use only one of --apply or --verify.");
      mode = "verify";
      continue;
    }
    if (arg.startsWith("--organization=")) {
      organizationId = arg.slice("--organization=".length);
      continue;
    }
    if (arg === "--organization") {
      organizationId = args[index + 1] ?? "";
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (organizationId && !UUID_RE.test(organizationId)) {
    throw new Error(`--organization must be a UUID, received: ${organizationId}`);
  }
  return { help: false, mode, organizationId };
}

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in .env.local.`);
  return value;
}

function createR2Client(accountId, accessKeyId, secretAccessKey) {
  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
}

function readConfig() {
  const accountId = requireEnv("R2_ACCOUNT_ID");
  const legacy = {
    bucket: requireEnv("R2_BUCKET_NAME"),
    client: createR2Client(
      accountId,
      requireEnv("R2_ACCESS_KEY_ID"),
      requireEnv("R2_SECRET_ACCESS_KEY"),
    ),
  };
  const publicTarget = {
    bucket: requireEnv("R2_PUBLIC_BUCKET_NAME"),
    client: createR2Client(
      accountId,
      requireEnv("R2_PUBLIC_ACCESS_KEY_ID"),
      requireEnv("R2_PUBLIC_SECRET_ACCESS_KEY"),
    ),
  };
  const privateTarget = {
    bucket: requireEnv("R2_PRIVATE_BUCKET_NAME"),
    client: createR2Client(
      accountId,
      requireEnv("R2_PRIVATE_ACCESS_KEY_ID"),
      requireEnv("R2_PRIVATE_SECRET_ACCESS_KEY"),
    ),
  };

  const buckets = [legacy.bucket, publicTarget.bucket, privateTarget.bucket];
  if (new Set(buckets).size !== buckets.length) {
    throw new Error("Legacy, public and private bucket names must all be different.");
  }
  return { legacy, public: publicTarget, private: privateTarget };
}

async function listSourceObjects(source, organizationId) {
  const objects = [];
  let continuationToken;
  do {
    const response = await source.client.send(
      new ListObjectsV2Command({
        Bucket: source.bucket,
        Prefix: organizationId ? `${organizationId}/` : undefined,
        ContinuationToken: continuationToken,
      }),
    );
    objects.push(...(response.Contents ?? []).filter((object) => object.Key && !object.Key.endsWith("/")));
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

async function headObject(target, key) {
  try {
    return await target.client.send(new HeadObjectCommand({ Bucket: target.bucket, Key: key }));
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (error?.name === "NotFound" || error?.name === "NoSuchKey" || status === 404) return null;
    throw error;
  }
}

async function readObject(target, key) {
  const response = await target.client.send(new GetObjectCommand({ Bucket: target.bucket, Key: key }));
  if (!response.Body) throw new Error(`R2 returned an empty response body for ${target.bucket}/${key}.`);
  return { response, bytes: Buffer.from(await response.Body.transformToByteArray()) };
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function copyMissingObject(source, target, key, expectedSize) {
  const { response, bytes } = await readObject(source, key);
  if (expectedSize !== undefined && bytes.length !== expectedSize) {
    throw new Error(`Source size changed while reading ${key}: listed ${expectedSize}, read ${bytes.length}.`);
  }

  await target.client.send(
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: key,
      Body: bytes,
      ContentLength: bytes.length,
      ContentType: response.ContentType,
      CacheControl: response.CacheControl,
      ContentDisposition: response.ContentDisposition,
      ContentEncoding: response.ContentEncoding,
      ContentLanguage: response.ContentLanguage,
      Expires: response.Expires,
      Metadata: response.Metadata,
    }),
  );

  const copied = await readObject(target, key);
  if (copied.bytes.length !== bytes.length || sha256(copied.bytes) !== sha256(bytes)) {
    throw new Error(`Verification failed after copying ${key} to ${target.bucket}.`);
  }
}

async function verifyObject(source, target, key) {
  const [sourceObject, targetObject] = await Promise.all([
    readObject(source, key),
    readObject(target, key),
  ]);
  return (
    sourceObject.bytes.length === targetObject.bytes.length &&
    sha256(sourceObject.bytes) === sha256(targetObject.bytes)
  );
}

function emptySummary(mode) {
  return {
    mode,
    scanned: 0,
    public: 0,
    private: 0,
    unknown: 0,
    missing: 0,
    present: 0,
    copied: 0,
    verified: 0,
    conflicts: 0,
    failures: 0,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const config = readConfig();
  const summary = emptySummary(options.mode);
  console.log(`Mode: ${options.mode}`);
  console.log(`Source: ${config.legacy.bucket}`);
  console.log(`Public destination: ${config.public.bucket}`);
  console.log(`Private destination: ${config.private.bucket}`);
  console.log(`Organization: ${options.organizationId ?? "all"}`);
  console.log("The source bucket will not be changed or deleted.\n");

  const objects = await listSourceObjects(config.legacy, options.organizationId);
  summary.scanned = objects.length;

  for (const object of objects) {
    const key = object.Key;
    const classification = classifyLegacyObjectKey(key);
    if (classification === "unknown") {
      summary.unknown += 1;
      console.warn(`[UNKNOWN] ${key}`);
      continue;
    }

    summary[classification] += 1;
    const target = config[classification];
    try {
      const destinationHead = await headObject(target, key);
      if (!destinationHead) {
        summary.missing += 1;
        if (options.mode === "apply") {
          await copyMissingObject(config.legacy, target, key, object.Size);
          summary.copied += 1;
          summary.verified += 1;
          console.log(`[COPIED+VERIFIED] ${classification} ${key}`);
        } else {
          console.log(`[MISSING] ${classification} ${key}`);
        }
        continue;
      }

      summary.present += 1;
      if (destinationHead.ContentLength !== object.Size) {
        summary.conflicts += 1;
        console.error(
          `[CONFLICT] ${key} source=${object.Size ?? "unknown"} destination=${destinationHead.ContentLength ?? "unknown"}; not overwritten`,
        );
        continue;
      }

      if (options.mode === "verify") {
        if (await verifyObject(config.legacy, target, key)) {
          summary.verified += 1;
          console.log(`[VERIFIED] ${classification} ${key}`);
        } else {
          summary.conflicts += 1;
          console.error(`[CONFLICT] ${key} has the same size but different bytes; not overwritten`);
        }
      } else {
        console.log(`[PRESENT] ${classification} ${key}`);
      }
    } catch (error) {
      summary.failures += 1;
      console.error(`[FAILED] ${key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  console.log("\nSummary:");
  console.table(summary);

  if (options.mode === "dry-run") {
    console.log("Dry-run only. Run with --apply to copy missing classified objects.");
  }
  if (summary.unknown || summary.conflicts || summary.failures || (options.mode === "verify" && summary.missing)) {
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
