export const MEMBERS_PAGE_SIZES = [3, 5, 6, 10, 25, 30, 50, 100];
export const DEFAULT_MEMBERS_PAGE_SIZE = 50;

export function isMembersPageSize(value: number): boolean {
  return MEMBERS_PAGE_SIZES.includes(value);
}

/** Explicit URL choices take precedence over the user's saved default. */
export function resolveMembersPageSize(requested: string | undefined, preferred: number): number {
  const size = Number(requested);
  if (isMembersPageSize(size)) return size;
  return isMembersPageSize(preferred) ? preferred : DEFAULT_MEMBERS_PAGE_SIZE;
}
