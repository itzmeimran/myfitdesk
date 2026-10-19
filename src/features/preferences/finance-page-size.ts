/** Keep in sync with FitDeskAndroid/src/features/finance/finance-page-size.ts. */
export const FINANCE_PAGE_SIZES = [10, 25, 50, 100];
export const DEFAULT_FINANCE_PAGE_SIZE = 25;

export function isFinancePageSize(value: number): boolean {
  return FINANCE_PAGE_SIZES.includes(value);
}
