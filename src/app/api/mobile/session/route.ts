import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { listWorkspaces } from "@/core/auth/workspaces";
import { mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";

/** Transport only: the browser's session resolver owns all access and billing gates. */
async function handleGET(request: Request) {
  return withMobileAuth(request, async (userId) => {
    try {
      const ctx = await getSessionContext();
      // Keep the response to what the native session actually consumes.
      const { email, firstName, lastName, loginPhone, role, organization, branches, billing, paymentPermissions } = ctx;
      return mobileJson({ result: { status: "ready", live: { userId, email, firstName, lastName, loginPhone, role, organization, branches, billing, paymentPermissions } } });
    } catch (cause) {
      if (isRedirectError(cause)) {
        const path = new URL(getURLFromRedirectError(cause), "http://mobile.invalid").pathname;
        if (path === "/select-workspace") {
          const workspaces = (await listWorkspaces(userId)).map((row) => ({ id: row.organization_id, name: row.organization?.name ?? "Gym workspace", role: row.role }));
          return mobileJson({ result: { status: "selectWorkspace", live: null, workspaces } });
        }
      }
      return responseForThrown(cause, "session");
    }
  });
}

export const GET = withApiMonitoring(handleGET);
