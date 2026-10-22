/**
 * The front desk: one Durable Object per device serial that remembers whether the app has
 * work queued for it, so the relay can answer a device's routine check-ins itself and only
 * call the app when there is something to hand over.
 *
 * Why it exists: a device cannot be reached from the internet, it calls us. Getting a command
 * to it quickly means it calls often. Forwarding every one of those calls to Vercel would use
 * the Hobby plan's CPU allowance; answering "nothing for you" here costs the app nothing.
 *
 * It also HOLDS an idle check-in open instead of answering at once. A held check-in is answered
 * the instant the app announces work (a signal), so a command reaches the device in well under
 * a second, and the device asks far less often because each question lasts several seconds.
 * How long a device tolerates waiting is unknown, so the hold starts short, grows while it works
 * and shrinks the moment a device abandons a held check-in (its next check-in arrives while the
 * old one is still held).
 *
 * The state:
 *   hasWork  the app has said "there is a command for this device" (or the device just
 *            reported a result, after which the next command may already be waiting)
 *   version  counts those announcements, so one that arrives while a forwarded check-in is
 *            still being answered "nothing" is not wiped out by that answer
 *   hold     how long this device has shown it will wait for an answer
 *
 * Kept free of any Cloudflare import on purpose: this file also runs under Node in the tests.
 * The source of truth for the queue stays in the app's database; if this state is lost, the
 * worst case is that the next heartbeat (at most HEARTBEAT_MS away) picks the work up.
 */

/** How often a device's check-in is forwarded anyway: it keeps "online" and attendance coverage moving in the app. */
export const HEARTBEAT_MS = 60_000;
/** The first hold for a device nobody has measured yet. */
export const HOLD_START_MS = 10_000;
/** The shortest hold worth having. */
export const HOLD_MIN_MS = 2_000;
/** How much a hold grows after HOLDS_BEFORE_GROWING holds in a row that the device sat through. */
export const HOLD_STEP_MS = 2_000;
export const HOLDS_BEFORE_GROWING = 10;
/** A device that comes back this much sooner than the hold it was given has abandoned it. */
const ABANDON_SLACK_MS = 500;
/** On abandonment the hold drops to this share of how long the device actually waited. */
const SHRINK_TO = 0.6;
/** Timers can fire a hair early. */
const TIMER_SLACK_MS = 50;

type StorageLike = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
};
type StateLike = {
  storage: StorageLike;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
};

export type PollDecision = { forward: boolean; version: number };

/** What the relay needs from a desk, whether it is the real Durable Object or a test stand-in. */
export type Desk = {
  /**
   * A device checked in: answer it here (forward: false) or pass it to the app? With a
   * `maxHoldMs` the answer may take a while: the check-in is held until work arrives, the
   * heartbeat is due or the hold runs out.
   */
  poll(serial: string, maxHoldMs?: number): Promise<PollDecision>;
  /** The forwarded check-in was answered. `gotCommand`: the app handed over a command. */
  settle(serial: string, version: number, gotCommand: boolean): Promise<void>;
  /** The app queued a command for this device. */
  signal(serial: string): Promise<void>;
  /** The device reported a command's result: the next one may already be waiting. */
  result(serial: string): Promise<void>;
};

type Parked = {
  release: (decision: PollDecision) => void;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
  plannedMs: number;
};

export class DeviceDesk {
  /** Replaced in tests. */
  clock: () => number = () => Date.now();
  /** The hold rules; tests shrink them so a hold lasts milliseconds. */
  tuning = { min: HOLD_MIN_MS, step: HOLD_STEP_MS, growAfter: HOLDS_BEFORE_GROWING, abandonSlack: ABANDON_SLACK_MS };
  private hasWork = false;
  private version = 0;
  private lastForwardAt = 0;
  private hold = HOLD_START_MS;
  private holdsInARow = 0;
  private parked: Parked | null = null;

  constructor(private readonly state: StateLike) {
    void state.blockConcurrencyWhile(async () => {
      this.hasWork = (await state.storage.get<boolean>("hasWork")) ?? false;
      this.version = (await state.storage.get<number>("version")) ?? 0;
      this.hold = (await state.storage.get<number>("hold")) ?? HOLD_START_MS;
    });
  }

  private async save() {
    await this.state.storage.put("hasWork", this.hasWork);
    await this.state.storage.put("version", this.version);
  }

  private async saveHold() {
    await this.state.storage.put("hold", this.hold);
  }

  /** The parked check-in, if any, is answered "go to the app" now. */
  private wake() {
    const parked = this.parked;
    if (!parked) return;
    this.parked = null;
    clearTimeout(parked.timer);
    this.lastForwardAt = this.clock();
    parked.release({ forward: true, version: this.version });
  }

  private async poll(maxHoldMs: number): Promise<PollDecision> {
    const now = this.clock();

    // A new check-in while one is still held: the device gave up on the old one.
    if (this.parked) {
      const old = this.parked;
      this.parked = null;
      clearTimeout(old.timer);
      const waited = now - old.startedAt;
      if (waited < old.plannedMs - this.tuning.abandonSlack) {
        this.hold = Math.max(this.tuning.min, Math.floor(waited * SHRINK_TO));
        this.holdsInARow = 0;
        await this.saveHold();
      }
      old.release({ forward: false, version: this.version });
    }

    const heartbeatDue = now - this.lastForwardAt >= HEARTBEAT_MS;
    if (this.hasWork || heartbeatDue) {
      this.lastForwardAt = now;
      return { forward: true, version: this.version };
    }

    const hold = Math.min(maxHoldMs, this.hold);
    if (hold < this.tuning.min) return { forward: false, version: this.version };
    const plannedMs = Math.min(hold, HEARTBEAT_MS - (now - this.lastForwardAt));
    return new Promise<PollDecision>((resolve) => {
      const parked: Parked = {
        startedAt: now,
        plannedMs,
        release: resolve,
        timer: setTimeout(() => {
          if (this.parked !== parked) return;
          this.parked = null;
          const later = this.clock();
          if (this.hasWork || later - this.lastForwardAt >= HEARTBEAT_MS - TIMER_SLACK_MS) {
            this.lastForwardAt = later;
            resolve({ forward: true, version: this.version });
            return;
          }
          // The device sat through a whole hold. After enough of those, try a longer one.
          this.holdsInARow += 1;
          if (this.holdsInARow >= this.tuning.growAfter && this.hold < maxHoldMs) {
            this.holdsInARow = 0;
            this.hold = Math.min(maxHoldMs, this.hold + this.tuning.step);
            void this.saveHold();
          }
          resolve({ forward: false, version: this.version });
        }, plannedMs),
      };
      this.parked = parked;
    });
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const body = (await request.json().catch(() => ({}))) as { version?: number; gotCommand?: boolean; maxHoldMs?: number };
    switch (path) {
      case "/poll": {
        const maxHoldMs = Number.isFinite(body.maxHoldMs) ? Math.max(0, Math.min(body.maxHoldMs as number, 55_000)) : 0;
        return Response.json(await this.poll(maxHoldMs));
      }
      case "/settle": {
        if (body.gotCommand) this.hasWork = true;
        else if (body.version === this.version) this.hasWork = false;
        await this.save();
        return Response.json({ ok: true });
      }
      case "/signal": {
        this.version += 1;
        this.hasWork = true;
        this.wake();
        await this.save();
        return Response.json({ ok: true });
      }
      case "/result": {
        this.hasWork = true;
        this.wake();
        await this.save();
        return Response.json({ ok: true });
      }
      default:
        return new Response("Not Found", { status: 404 });
    }
  }
}

type NamespaceLike = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> };
};

/** A Desk backed by the Durable Object namespace. One object per serial. */
export function deskClient(namespace: NamespaceLike): Desk {
  const call = async (serial: string, op: string, payload: Record<string, unknown> = {}) => {
    const stub = namespace.get(namespace.idFromName(serial));
    const response = await stub.fetch(`https://desk/${op}`, { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(`desk ${op} failed`);
    return response;
  };
  return {
    async poll(serial, maxHoldMs = 0) {
      return (await (await call(serial, "poll", { maxHoldMs })).json()) as PollDecision;
    },
    async settle(serial, version, gotCommand) {
      await call(serial, "settle", { version, gotCommand });
    },
    async signal(serial) {
      await call(serial, "signal");
    },
    async result(serial) {
      await call(serial, "result");
    },
  };
}
