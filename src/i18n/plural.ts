import { useCallback } from 'react';
import { formatNumber } from '@/lib/format';
import { useI18n, type TranslationKey } from './I18nProvider';
import type { Dictionary } from './locales/en';

/** A countable noun with its own plural forms under `counts` in the dictionary. */
export type CountNoun = keyof Dictionary['counts'];

type PluralForm = keyof Dictionary['counts'][CountNoun];

const FORMS: readonly PluralForm[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

/**
 * "3 أصناف", "صنف واحد", "11 صنفًا" — a count with its noun in the right form.
 *
 * Arabic has six plural categories and a single "{count} صنف" template reads
 * wrong for most of them ("3 صنف"). Intl.PluralRules picks the category for
 * the language, and the dictionary holds one phrase per category, so every
 * count on a page agrees with its noun in both languages.
 */
export function useCountLabel() {
  const { language, t } = useI18n();

  return useCallback(
    (noun: CountNoun, count: number): string => {
      const category = new Intl.PluralRules(language === 'ar' ? 'ar' : 'en').select(count);
      const form: PluralForm = (FORMS as readonly string[]).includes(category)
        ? (category as PluralForm)
        : 'other';
      const key = `counts.${noun}.${form}` as TranslationKey;
      return t(key, { count: formatNumber(count, { language }) });
    },
    [language, t],
  );
}
