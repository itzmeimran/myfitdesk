import { isBiometricLine } from "../../../src/features/smart-access/adms-protocol";

export type K90RelayEnv = {
  K90_BACKUP_SERIAL?: string;
  K90_BACKUP_RPC_URL?: string;
  K90_BACKUP_ANON_KEY?: string;
  K90_BACKUP_RELAY_TOKEN?: string;
};

type Job = {
  id: number;
  proof?: string;
  phase?: "backup" | "restore_fingerprint" | "verify_restore";
  command?: string;
  pin?: string;
  enrollmentId?: string;
  keyHex?: string;
  ciphertext?: string;
  handled?: boolean;
};
type Slot = { finger_index: number; flags: number; template: string };
const MIN_ID = 1_800_000_000;
const MAX_ID = 1_840_000_003;
const WIRE_FORMAT = "adms-fingertmp-v1";
const SDK_FORMAT = "zkemkeeper-get-user-tmp-ex-str-v1";

const commandId = (id: number) => Number.isSafeInteger(id) && ((id >= MIN_ID && id <= MAX_ID) || (id > 1_850_000_000 && id <= 1_860_000_000));

export function k90RelayFor(env: K90RelayEnv, serial: string, peer: string | null, fetchImpl: typeof fetch) {
  const { K90_BACKUP_SERIAL, K90_BACKUP_RPC_URL, K90_BACKUP_ANON_KEY, K90_BACKUP_RELAY_TOKEN } = env;
  // The private relay RPC checks the current approved IP under the device lock.
  if (serial !== K90_BACKUP_SERIAL || !peer ||
      !K90_BACKUP_RPC_URL || !/^https:\/\/[a-z0-9]+\.supabase\.co\/rest\/v1\/rpc\/k90_fingerprint_relay$/.test(K90_BACKUP_RPC_URL) ||
      !K90_BACKUP_ANON_KEY || !K90_BACKUP_RELAY_TOKEN || !/^[0-9a-f]{64}$/.test(K90_BACKUP_RELAY_TOKEN)) return null;

  const rpc = async (operation: string, args: Record<string, unknown> = {}): Promise<Job | null> => {
    try {
      const response = await fetchImpl(K90_BACKUP_RPC_URL, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(1750),
        headers: { "content-type": "application/json", apikey: K90_BACKUP_ANON_KEY },
        body: JSON.stringify({ p_token: K90_BACKUP_RELAY_TOKEN, p_serial: serial, p_peer: peer, p_operation: operation, ...args }),
      });
      return response.ok ? await response.json() as Job | null : null;
    } catch {
      return null;
    }
  };

  return {
    async networkProof(challenge: string) {
      return (await rpc("network_proof", { p_pin: challenge }))?.proof ?? null;
    },
    async command() {
      const job = await rpc("claim");
      if (!job || !commandId(job.id)) return null;
      if (job.command && /^DATA DELETE USERINFO PIN=[A-Z0-9][A-Z0-9_-]{0,31}$/.test(job.command) &&
          job.id > 1_850_000_000 && job.id <= 1_860_000_000) return `C:${job.id}:${job.command}\n`;
      if (job.command && /^DATA (?:QUERY FINGERTMP|UPDATE USERINFO) PIN=[A-Z0-9][A-Z0-9_-]{0,31}(?:[\t ][\t -~]+)?$/.test(job.command)) {
        return `C:${job.id}:${job.command}\n`;
      }
      if (job.phase !== "restore_fingerprint" || !job.pin || !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(job.pin)) return null;
      try {
        const slot = await openSlot(job);
        return `C:${job.id}:DATA UPDATE FINGERTMP PIN=${job.pin}\tFID=0\tSize=${slot.template.length}\tValid=1\tTMP=${slot.template}\n`;
      } catch {
        return null;
      }
    },
    async results(body: string) {
      const remaining: string[] = [];
      for (const line of body.split(/\r?\n/)) {
        const values = new URLSearchParams(line);
        const id = Number(values.get("ID"));
        const result = values.get("Return");
        if (!commandId(id) || result === null || !/^-?\d{1,8}$/.test(result)) {
          if (line.trim()) remaining.push(line);
          continue;
        }
        await rpc("result", { p_device_command_id: id, p_result: Number(result) });
      }
      return remaining.join("\n");
    },
    async capture(body: string) {
      const candidates = new Map<string, Slot[]>();
      for (const line of body.split(/\r?\n/)) {
        const match = /^\s*(?:FP|FINGERTMP)\s+PIN=([A-Za-z0-9][A-Za-z0-9_-]{0,31})\s+FID=([0-9])\s+Size=(\d{1,5})\s+Valid=(1)\s+TMP=([A-Za-z0-9+/=]{1,8192})\s*$/i.exec(line);
        if (!match || Number(match[3]) !== match[5].length) continue;
        const pin = match[1].toUpperCase();
        const entries = candidates.get(pin) ?? [];
        entries.push({ finger_index: Number(match[2]), flags: 1, template: match[5] });
        candidates.set(pin, entries);
      }

      // The verified app enrollment path writes slot zero. Unknown or mixed slots do not certify a backup.
      if (candidates.size === 1) {
        const [pin, entries] = [...candidates.entries()][0];
        if (entries.length === 1 && entries[0].finger_index === 0 && entries[0].template.length <= 3000) {
          const slot = entries[0];
          const job = await rpc("prepare_upload", { p_pin: pin });
          if (job && commandId(job.id)) {
            try {
              const ciphertext = job.phase === "backup" ? await sealSlot(job, slot) :
                job.phase === "verify_restore" && (await openSlot(job)).template === slot.template ? job.ciphertext : undefined;
              if (ciphertext) await rpc("commit_upload", { p_pin: pin, p_device_command_id: job.id, p_ciphertext: ciphertext });
            } catch {
              // Failed authenticated encryption leaves the existing good backup intact.
            }
          }
        }
      }
      return body.split(/\r?\n/).filter((line) => !isBiometricLine(line)).join("\n");
    },
  };
}

function bytesFrom64(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function bytesTo64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function aad(job: Job) {
  if (!job.enrollmentId || !/^[0-9a-f-]{36}$/.test(job.enrollmentId)) throw new Error("Invalid enrollment");
  return new TextEncoder().encode(`mfd:k90-pro:v1:${job.enrollmentId}:fingerprint`);
}

async function encryptionKey(job: Job, operation: "encrypt" | "decrypt") {
  if (!job.keyHex || !/^[0-9a-f]{64}$/.test(job.keyHex)) throw new Error("Missing enrollment key");
  const bytes = Uint8Array.from(job.keyHex.match(/../g)!, (part) => Number.parseInt(part, 16));
  try {
    return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [operation]);
  } finally {
    bytes.fill(0);
  }
}

async function sealSlot(job: Job, slot: Slot) {
  const clear = new TextEncoder().encode(JSON.stringify({ format: WIRE_FORMAT, slots: [slot] }));
  try {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad(job) },
      await encryptionKey(job, "encrypt"), clear));
    return btoa(String.fromCharCode(...nonce, ...encrypted));
  } finally {
    clear.fill(0);
  }
}

async function openSlot(job: Job): Promise<Slot> {
  if (!job.ciphertext) throw new Error("No fingerprint backup");
  const envelope = bytesFrom64(job.ciphertext);
  const clear = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: envelope.subarray(0, 12), additionalData: aad(job) },
    await encryptionKey(job, "decrypt"), envelope.subarray(12)));
  try {
    const backup = JSON.parse(new TextDecoder().decode(clear)) as { format?: string; slots?: Slot[] };
    const slot = backup.slots?.[0];
    if (backup.slots?.length !== 1 || !slot || slot.finger_index !== 0 || slot.flags !== 1 ||
        !/^[A-Za-z0-9+/=]{1,3000}$/.test(slot.template)) throw new Error("Invalid fingerprint backup");
    if (backup.format === WIRE_FORMAT) return slot;
    if (backup.format !== SDK_FORMAT) throw new Error("Unknown fingerprint format");
    const padded = bytesFrom64(slot.template);
    if (padded.length !== 960 || !padded.subarray(954).every((byte) => byte === 0)) {
      throw new Error("Unsupported legacy template format");
    }
    return { ...slot, template: bytesTo64(padded.subarray(0, 954)) };
  } finally {
    clear.fill(0);
  }
}
