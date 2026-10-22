/**
 * The front desk: one Durable Object per device serial that remembers whether the app has
 * work queued for it, so the relay can answer a device's routine check-ins itself and only
 * call the app when there is something to hand over.
 *
 * Why it exists: a device cannot be reached from the internet, it calls us. Getting a command
 * to it in a second or two means it calls every few seconds. Forwarding every one of those
 * calls to Vercel would use the Hobby plan's CPU allowance; answering "nothing for you"
 * here costs the app nothing.
 *
 * The state is two numbers:
 *   hasWork  the app has said "there is a command for this device" (or the device just
 *            reported a result, after which the next command may already be waiting)
 *   version  counts those announcements, so one that arrives while a forwarded check-in is
 *            still being answered "nothing" is not wiped out by that answer
 *
 * Kept free of any Cloudflare import on purpose: this file also runs under Node in the tests.
 * The source of truth for the queue stays in the app's database; if this state is lost, the
 * worst case is that the next heartbeat (at most HEARTBEAT_MS away) picks the work up.
 */

/** How often a device's check-in is forwarded anyway: it keeps "online" and attendance coverage moving in the app. */
export const HEARTBEAT_MS = 60_000;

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
  /** A device checked in: answer it here (forward: false) or pass it to the app? */
  poll(serial: string): Promise<PollDecision>;
  /** The forwarded check-in was answered. `gotCommand`: the app handed over a command. */
  settle(serial: string, version: number, gotCommand: boolean): Promise<void>;
  /** The app queued a command for this device. */
  signal(serial: string): Promise<void>;
  /** The device reported a command's result: the next one may already be waiting. */
  result(serial: string): Promise<void>;
};

export class DeviceDesk {
  /** Replaced in tests. */
  clock: () => number = () => Date.now();
  private hasWork = false;
  private version = 0;
  private lastForwardAt = 0;

  constructor(private readonly state: StateLike) {
    void state.blockConcurrencyWhile(async () => {
      this.hasWork = (await state.storage.get<boolean>("hasWork")) ?? false;
      this.version = (await state.storage.get<number>("version")) ?? 0;
    });
  }

  private async save() {
    await this.state.storage.put("hasWork", this.hasWork);
    await this.state.storage.put("version", this.version);
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const body = (await request.json().catch(() => ({}))) as { version?: number; gotCommand?: boolean };
    switch (path) {
      case "/poll": {
        const now = this.clock();
        const forward = this.hasWork || now - this.lastForwardAt >= HEARTBEAT_MS;
        if (forward) this.lastForwardAt = now;
        return Response.json({ forward, version: this.version } satisfies PollDecision);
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
        await this.save();
        return Response.json({ ok: true });
      }
      case "/result": {
        this.hasWork = true;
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
    async poll(serial) {
      return (await (await call(serial, "poll")).json()) as PollDecision;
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
