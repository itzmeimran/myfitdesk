import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { MOBILE_ACTIONS, type MobileAction } from "../registry";

/**
 * POST /api/mobile/actions/<name> — runs one allowlisted server action for
 * the Android app, authenticated by `Authorization: Bearer <access token>`.
 *
 * Body: multipart/form-data (or urlencoded) for FormData actions, or JSON
 * `{ "args": [...] }` for plain-function ones — see ./registry.ts for which
 * is which. Response shape: core/http/mobile-api.ts.
 */
async function handlePOST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action: name } = await params;

  return withMobileAuth(request, async () => {
    const action = Object.hasOwn(MOBILE_ACTIONS, name) ? MOBILE_ACTIONS[name] : undefined;
    if (!action) {
      return mobileError(404, "unknown_action", "This action isn't available in the app.");
    }

    const input = await readInput(request, action.kind);
    if (input === null) {
      return mobileError(400, "bad_request", "The request body wasn't in the expected format.");
    }

    try {
      const result =
        action.kind === "form" ? await action.run(input as FormData) : await action.run(input as unknown[]);
      return mobileJson({ result: result ?? null });
    } catch (err) {
      return responseForThrown(err, name);
    }
  });
}

async function readInput(request: Request, kind: MobileAction["kind"]): Promise<FormData | unknown[] | null> {
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (kind === "form") {
      if (
        !contentType.startsWith("multipart/form-data") &&
        !contentType.startsWith("application/x-www-form-urlencoded")
      ) {
        return null;
      }
      return await request.formData();
    }
    if (!contentType.startsWith("application/json")) return null;
    const body: unknown = await request.json();
    const input = typeof body === "object" && body !== null ? (body as { args?: unknown }).args : undefined;
    return Array.isArray(input) ? input : null;
  } catch {
    return null;
  }
}

export const POST = withApiMonitoring(handlePOST);
