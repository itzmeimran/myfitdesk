import { createListPageCache, fetchListPage } from "@/features/dashboard/list-page-cache";
import type { ExpiryPage } from "./sections";

export const useExpiryPage = createListPageCache<ExpiryPage>(async key => {
  const [scope, params] = JSON.parse(key) as [string, string];
  return fetchListPage<ExpiryPage>("/api/expiry-watch?" + params, scope);
});
