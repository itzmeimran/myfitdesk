/** Capitalize uniformly lower/upper-case words for display, preserving
 * intentional mixed case (e.g. McDonald). Never write this back to storage. */
export function formatDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, " ").replace(/\p{L}+/gu, (word) => {
    if (word !== word.toLocaleLowerCase() && word !== word.toLocaleUpperCase()) return word;
    return word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase();
  });
}
