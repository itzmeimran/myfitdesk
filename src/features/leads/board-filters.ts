export const LEADS_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_LEADS_PAGE_SIZE = LEADS_PAGE_SIZES[0];

export const LEAD_STATUS_FILTERS = [
  "all", "due_follow_up", "new", "contacted", "follow_up", "trial", "converted", "lost",
] as const;
export type LeadStatusFilter = (typeof LEAD_STATUS_FILTERS)[number];

export const LEAD_SOURCE_FILTERS = [
  "all", "walk_in", "instagram", "facebook", "website", "whatsapp", "referral", "advertisement", "other",
] as const;
export type LeadSourceFilter = (typeof LEAD_SOURCE_FILTERS)[number];
