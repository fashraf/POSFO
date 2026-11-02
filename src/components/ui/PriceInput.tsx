import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
} from 'react';
import { Input, type InputProps } from './Input';
import { DEFAULT_CURRENCY, formatNumber } from '@/lib/format';
import { MAX_MONEY } from '@/lib/limits';
import { useI18n, useTranslation } from '@/i18n';

export interface PriceInputProps extends Omit<InputProps, 'type' | 'trailingAddon'> {
  /** ISO currency code shown at the end of the field. */
  currency?: string;
  /**
   * Accept a negative amount (an opening balance that is owed, a correction).
   * Off by default: a minus typed into a price is reported, not swallowed.
   */
  allowNegative?: boolean;
  /** Largest amount accepted, in major units. Defaults to 1,000,000.00. */
  max?: number;
}

/** Either minus sign a keyboard or a paste may produce. */
const MINUS = /^\s*[-−‒–﹣－]/;

/**
 * Digits, one decimal point, at most two decimals, and a leading minus.
 *
 * The minus is kept even where negatives are not allowed. Stripping it turned
 * "-1" into "1.00" with no word to the user, so a negative opening balance
 * was quietly saved as a positive one. Kept, it reaches validation and the
 * field says why it is wrong.
 */
function sanitise(raw: string): string {
  const negative = MINUS.test(raw);
  const cleaned = raw.replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  const body = rest.length === 0 ? whole : `${whole}.${rest.join('').slice(0, 2)}`;
  return negative ? `-${body}` : body;
}

export type MoneyFieldProblem = 'negative' | 'tooLarge' | null;

/**
 * What is wrong with a money field's text, if anything.
 *
 * Shared so a form can refuse to save on exactly the rule the field shows.
 */
export function moneyFieldProblem(
  value: string | number | null | undefined,
  { allowNegative = false, max = MAX_MONEY }: { allowNegative?: boolean; max?: number } = {},
): MoneyFieldProblem {
  const text = value == null ? '' : String(value).trim();
  if (text === '' || text === '-' || text === '.') return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  if (!allowNegative && (parsed < 0 || text.startsWith('-'))) return parsed === 0 ? null : 'negative';
  if (Math.abs(parsed) > max) return 'tooLarge';
  return null;
}

/**
 * A money field.
 *
 * While the field has focus it shows exactly what was typed and does not
 * reformat. Callers almost always convert to integer halalas and back on every
 * change, and that round trip rewrites "1" as "1.00" mid-keystroke, which moves
 * the caret and makes the field feel like it is fighting you. Holding a local
 * draft during focus and reconciling on blur fixes that for every call site at
 * once, without any of them changing.
 *
 * It also reports a negative amount (unless `allowNegative`) and one above
 * `max` right under the field, and marks the input invalid for the browser so
 * a native form submit stops there too.
 *
 * Rendered as a text input rather than `type="number"`: number inputs swallow
 * intermediate states like "1." and bring their own caret quirks.
 */
export const PriceInput = forwardRef<HTMLInputElement, PriceInputProps>(function PriceInput(
  {
    currency = DEFAULT_CURRENCY,
    allowNegative = false,
    max = MAX_MONEY,
    className,
    value,
    onChange,
    onBlur,
    onFocus,
    invalid,
    'aria-describedby': describedBy,
    ...props
  },
  ref,
) {
  const { t } = useTranslation();
  const { language } = useI18n();
  const errorId = useId();
  const [draft, setDraft] = useState<string>(value == null ? '' : String(value));
  const focused = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  /* Accept updates from the parent only while the field is idle. Applying them
     mid-edit is exactly what caused the interruption. */
  useEffect(() => {
    if (focused.current) return;
    setDraft(value == null ? '' : String(value));
  }, [value]);

  const problem = moneyFieldProblem(draft, { allowNegative, max });
  const message =
    problem === 'negative'
      ? t('moneyInput.negative')
      : problem === 'tooLarge'
        ? t('moneyInput.tooLarge', {
            max: `${formatNumber(max, { language, maximumFractionDigits: 2 })} ${currency}`,
          })
        : null;

  /* The browser's own validity follows the same rule, so a <form> submit is
     refused at this field even where the page has no check of its own. */
  useEffect(() => {
    inputRef.current?.setCustomValidity(message ?? '');
  }, [message]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const next = sanitise(event.target.value);
    setDraft(next);

    /* The parent still sees every keystroke, so live previews keep working —
       it just cannot push a reformatted value back until focus leaves. */
    if (onChange) {
      onChange({ ...event, target: { ...event.target, value: next } } as ChangeEvent<HTMLInputElement>);
    }
  }

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    focused.current = true;
    onFocus?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    focused.current = false;

    /* Tidy up once, now that typing is finished: "12." becomes "12", and an
       amount gains its second decimal place. A lone "-" is nothing. */
    const tidied =
      draft === '' || draft === '.' || draft === '-' || draft === '-.'
        ? ''
        : String(Number(draft) || 0);
    const formatted = tidied === '' ? '' : Number(tidied).toFixed(2);

    if (formatted !== draft) {
      setDraft(formatted);
      if (onChange) {
        onChange({
          ...event,
          target: { ...event.target, value: formatted },
        } as unknown as ChangeEvent<HTMLInputElement>);
      }
    }

    onBlur?.(event);
  }

  return (
    <div className="min-w-0">
      <Input
        ref={setRefs}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        value={draft}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        invalid={invalid || Boolean(message)}
        aria-describedby={[describedBy, message ? errorId : null].filter(Boolean).join(' ') || undefined}
        className={`text-start tabular ${className ?? ''}`}
        trailingAddon={<span className="text-xs font-medium text-ink-500">{currency}</span>}
        {...props}
      />
      {message && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-danger-600">
          {message}
        </p>
      )}
    </div>
  );
});
