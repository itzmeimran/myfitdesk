import type { LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";

/**
 * Pure template-variable resolution shared by the immediate "send now"
 * broadcast action (broadcast-actions.ts) and the scheduled-campaign
 * expander (campaign-scheduler.ts) — extracted here so scheduling a
 * broadcast for later does not mean a second copy of this logic that could
 * silently drift from what "send now" actually does.
 */

const MEMBER_NAME_KEYS = new Set(["name", "member_name", "customer_name"]);
const GYM_NAME_KEYS = new Set(["gym", "gym_name", "to_gym_name", "contact_gym_name"]);
const BRANCH_NAME_KEYS = new Set(["branch", "branch_name"]);

export function valueForBroadcastParameter(
  key: string,
  supplied: Record<string, string>,
  context: { memberName: string; gymName: string; branchName: string },
): string | null {
  if (MEMBER_NAME_KEYS.has(key)) return context.memberName;
  if (GYM_NAME_KEYS.has(key)) return context.gymName;
  if (BRANCH_NAME_KEYS.has(key)) return context.branchName;
  const value = supplied[key]?.trim();
  return value ? value : null;
}

export function buildBroadcastVariables(
  template: LiveWhatsAppTemplate,
  supplied: Record<string, string>,
  context: { memberName: string; gymName: string; branchName: string },
): { namedVariables?: Record<string, string>; positionalValues?: string[] } | { error: string } {
  if (template.parameterFormat === "named") {
    const values: Record<string, string> = {};
    for (const name of template.parameterNames) {
      const value = valueForBroadcastParameter(name, supplied, context);
      if (!value) return { error: `The template value "${name}" is required.` };
      values[name] = value;
    }
    return { namedVariables: values };
  }

  const values: string[] = [];
  for (let index = 1; index <= template.parameterCount; index += 1) {
    const value = supplied[String(index)]?.trim();
    if (!value) return { error: `Template variable {{${index}}} is required.` };
    values.push(value);
  }
  return { positionalValues: values };
}
