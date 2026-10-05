export const DEFAULT_WHATSAPP_HISTORY_PAGE_SIZE = 25;
export const MAX_WHATSAPP_HISTORY_PAGE_SIZE = 500;

export function isWhatsAppHistoryPageSize(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_WHATSAPP_HISTORY_PAGE_SIZE;
}

export function resolveWhatsAppHistoryPageSize(preferred: number | undefined): number {
  return preferred !== undefined && isWhatsAppHistoryPageSize(preferred) ? preferred : DEFAULT_WHATSAPP_HISTORY_PAGE_SIZE;
}
