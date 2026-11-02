/*
 * Upper bounds on what a form will accept.
 *
 * A price of 90,000,000,000,000 SAR was once saved without complaint. The
 * server enforces the same limits (422 with field errors); checking here
 * means the cashier or manager is told at the field, before saving.
 */

/** The largest price, cost, discount or amount, in halalas: 1,000,000.00 SAR. */
export const MAX_MONEY_H = 100_000_000;

/** The largest money value as typed into a field, in riyals. */
export const MAX_MONEY = MAX_MONEY_H / 100;

/** The largest quantity on a line, an adjustment, or a stock level. */
export const MAX_QUANTITY = 100_000;

/** What is wrong with a typed quantity, if anything: below zero or above the cap. */
export function quantityProblem(
  value: string | number | null | undefined,
  { allowNegative = false, max = MAX_QUANTITY }: { allowNegative?: boolean; max?: number } = {},
): 'negative' | 'tooLarge' | null {
  const text = value == null ? '' : String(value).trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  if (!allowNegative && parsed < 0) return 'negative';
  if (Math.abs(parsed) > max) return 'tooLarge';
  return null;
}

/** Move focus to the first field marked invalid, so the reason is in view. */
export function focusFirstInvalid(root: ParentNode = document): void {
  const field = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  field?.focus();
  field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
