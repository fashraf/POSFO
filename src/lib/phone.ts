/**
 * Phone numbers for customer and vendor records.
 *
 * A record's phone is how the shop reaches someone, so it must at least look
 * dialable: a Saudi mobile (05…), a Saudi landline (01…), or an international
 * number written with its country code (+…). "123" is none of those. The API
 * applies the same rule.
 */

/** Strip spacing and turn local Saudi forms into +966… */
export function normalisePhone(value: string): string {
  const compact = value.trim().replace(/[\s\-().]/g, '');
  if (!compact) return '';
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  if (compact.startsWith('+')) return compact;
  if (compact.startsWith('966')) return `+${compact}`;
  if (/^0[1-9]\d{7,8}$/.test(compact)) return `+966${compact.slice(1)}`;
  if (/^5\d{8}$/.test(compact)) return `+966${compact}`;
  return compact;
}

export function isValidPhone(value: string): boolean {
  const phone = normalisePhone(value);
  if (phone.startsWith('+966')) {
    /* Mobile: +9665 and 8 digits. Landline: +9661…+9667 and 7 digits. Unified 9200…: 8 digits after 92. */
    return /^\+966(5\d{8}|[1-7]\d{7}|9[2]\d{7}|800\d{7})$/.test(phone);
  }
  return /^\+[1-9]\d{7,14}$/.test(phone);
}
