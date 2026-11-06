import { PLATFORM_GYM_ID, MAX_PATH_LENGTH, VISITOR_COOKIE, isUuid } from "./constants";
import { isBotUserAgent } from "./bots";

export type TrackResult = { recorded: boolean; is_new: boolean };

export type TrackDeps = {
  /** Calls the track_pageview database function. Throws on failure. */
  track: (args: { eventId: string; visitorId: string; gymId: string; path: string }) => Promise<TrackResult>;
  /** Until public pages carry a real gym, only the platform id is accepted. */
  isKnownGym?: (gymId: string) => boolean | Promise<boolean>;
  onError?: (error: unknown) => void;
};

const MAX_BODY_BYTES = 4096;

const json = (body: Record<string, unknown>, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const bad = () => json({ ok: false, error: "invalid_request" }, 400);

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** The whole /api/track request, minus the database. The route only supplies `deps`. */
export async function handleTrackRequest(request: Request, deps: TrackDeps): Promise<Response> {
  if (isBotUserAgent(request.headers.get("user-agent"))) {
    return json({ ok: true, recorded: false, is_new: false }, 200);
  }

  const raw = await request.text().catch(() => null);
  if (raw === null || raw.length > MAX_BODY_BYTES) return bad();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return bad();
  }
  if (typeof body !== "object" || body === null) return bad();
  const { eventId, gymId, path } = body as Record<string, unknown>;
  const visitorId = readCookie(request.headers.get("cookie"), VISITOR_COOKIE);

  if (!isUuid(visitorId) || !isUuid(eventId) || !isUuid(gymId) || typeof path !== "string") {
    return bad();
  }
  const isKnownGym = deps.isKnownGym ?? ((id: string) => id === PLATFORM_GYM_ID);
  if (!(await isKnownGym(gymId))) return bad();

  try {
    const result = await deps.track({
      eventId,
      visitorId,
      gymId,
      path: path.slice(0, MAX_PATH_LENGTH),
    });
    return json({ ok: true, recorded: result.recorded, is_new: result.is_new }, 200);
  } catch (error) {
    deps.onError?.(error);
    return json({ ok: false, error: "server_error" }, 500);
  }
}
