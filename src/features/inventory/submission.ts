/** Allocate an intent ID at submit time, after hydration. Keep it unchanged
 * for retries; resetting or reopening the form starts a new intent. */
export function prepareInventorySubmission(form: HTMLFormElement): void {
  const input = form.elements.namedItem("idempotencyKey");
  if (input instanceof HTMLInputElement && !input.value) input.value = crypto.randomUUID();
}
