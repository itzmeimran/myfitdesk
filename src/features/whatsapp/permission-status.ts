export const WHATSAPP_PERMISSION_STATUSES = ["unknown", "opted_in", "opted_out"] as const;

export type WhatsAppPermissionStatus = (typeof WHATSAPP_PERMISSION_STATUSES)[number];

export function isWhatsAppPermissionStatus(value: unknown): value is WhatsAppPermissionStatus {
  return typeof value === "string" && WHATSAPP_PERMISSION_STATUSES.includes(value as WhatsAppPermissionStatus);
}

