/**
 * The `?branch=` search param is the source of truth for active branch scope
 * (plan.md §6.4). Every dashboard page reads it from its `searchParams` prop
 * and passes it to `getSessionContext`, rather than the layout guessing at it
 * — Next.js layouts don't receive `searchParams` since they don't rerender on
 * navigation.
 */
export function resolveBranchParam(searchParams: {
  branch?: string | string[];
}): string | undefined {
  const value = searchParams.branch;
  return Array.isArray(value) ? value[0] : value;
}
