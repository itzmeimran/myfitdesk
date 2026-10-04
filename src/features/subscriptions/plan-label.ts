/** Keep category context visible even after a package picker closes. */
export function planChoiceLabel(name: string, groupName?: string | null): string {
  return groupName ? `${name} · ${groupName}` : name;
}
