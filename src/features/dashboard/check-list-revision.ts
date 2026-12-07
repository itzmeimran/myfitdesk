"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { listRevision, listScope } from "./list-revision";

export async function checkListRevision(branch: string, view: "members" | "expiry", scope: string) {
  const ctx = await getSessionContext(branch);
  if (ctx.currentBranch?.id !== branch || listScope(ctx) !== scope ||
    (view === "expiry" && ctx.role === "trainer")) return null;
  return listRevision(branch, view);
}
