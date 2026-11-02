import {
  forwardRef,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';

export const inputBaseClasses =
  'block w-full rounded border border-ink-200 bg-surface text-base text-ink-900 shadow-xs transition-colors placeholder:text-ink-400 hover:border-ink-300 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/25 disabled:cursor-not-allowed disabled:bg-ink-50 disabled:text-ink-400';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  invalid?: boolean;
  /** Icon or text pinned to the start of the field. */
  leadingAddon?: ReactNode;
  /** Icon, unit, or button pinned to the end of the field. */
  trailingAddon?: ReactNode;
  inputSize?: 'sm' | 'md' | 'lg';
}

const SIZES = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3',
  lg: 'h-11 px-3.5 text-md',
} as const;

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid, leadingAddon, trailingAddon, inputSize = 'md', disabled, style, dir, ...props },
  ref,
) {
  /*
   * The field's padding follows the adornments' real width.
   *
   * A fixed 2.25rem gutter fitted an icon but not a unit like "SAR": at 200%
   * zoom, or with a larger font, the text ran under the amount. Each adornment
   * is measured instead, and the field pads its own start/end by exactly that.
   */
  const leadingRef = useRef<HTMLSpanElement>(null);
  const trailingRef = useRef<HTMLSpanElement>(null);
  const [gutters, setGutters] = useState<{ start?: number; end?: number }>({});

  useLayoutEffect(() => {
    if (!leadingAddon && !trailingAddon) return;

    const measure = () =>
      setGutters((current) => {
        const start = leadingRef.current?.offsetWidth || undefined;
        const end = trailingRef.current?.offsetWidth || undefined;
        return current.start === start && current.end === end ? current : { start, end };
      });

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (leadingRef.current) observer.observe(leadingRef.current);
    if (trailingRef.current) observer.observe(trailingRef.current);
    return () => observer.disconnect();
  }, [Boolean(leadingAddon), Boolean(trailingAddon)]); // eslint-disable-line react-hooks/exhaustive-deps

  const field = (
    <input
      ref={ref}
      disabled={disabled}
      dir={dir}
      aria-invalid={invalid || undefined}
      className={cn(
        inputBaseClasses,
        SIZES[inputSize],
        invalid && 'border-danger-500 focus:border-danger-500 focus:ring-danger-500/25',
        leadingAddon && 'ps-9',
        trailingAddon && 'pe-9',
        className,
      )}
      style={{
        ...(gutters.start ? { paddingInlineStart: gutters.start } : null),
        ...(gutters.end ? { paddingInlineEnd: gutters.end } : null),
        ...style,
      }}
      {...props}
    />
  );

  if (!leadingAddon && !trailingAddon) return field;

  /* The wrapper takes the field's direction. A money field is LTR inside an
     RTL page; with the wrapper left RTL its "end" adornment sat on the left
     while the field padded its right, so "SAR" landed on top of the digits. */
  return (
    <div className="relative" dir={dir}>
      {leadingAddon && (
        <span
          ref={leadingRef}
          className="pointer-events-none absolute inset-y-0 start-0 flex min-w-9 items-center justify-center px-2.5 text-ink-400 [&>svg]:h-4 [&>svg]:w-4"
        >
          {leadingAddon}
        </span>
      )}
      {field}
      {trailingAddon && (
        <span
          ref={trailingRef}
          className="absolute inset-y-0 end-0 flex min-w-9 items-center justify-center px-2.5 text-ink-400 [&>svg]:h-4 [&>svg]:w-4"
        >
          {trailingAddon}
        </span>
      )}
    </div>
  );
});
