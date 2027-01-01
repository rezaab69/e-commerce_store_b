// A day, or a day and a time, to fill in. Where the admin is in Persian the day is one of the Persian
// calendar, typed as ۱۴۰۵/۱۰/۱۱ or picked; elsewhere the field is the browser's own. Its value is the
// same everywhere: `2027-01-01`, or `2027-01-01T18:00` with a time, as the browser's fields have it.
import { systemClock } from '@sb/core';
import {
  isoOfJalali,
  jalaliInputOf,
  type JalaliDay,
  jalaliMonthLength,
  jalaliOf,
  parseJalaliInput,
} from '@sb/i18n';
import {
  Button,
  cn,
  FormField,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  type TextFieldProps,
} from '@sb/ui';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import {
  type ComponentProps,
  type JSX,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useController } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

type Value = string;

export interface DateInputProps extends Pick<
  ComponentProps<'input'>,
  | 'id'
  | 'className'
  | 'disabled'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'aria-label'
  | 'onBlur'
  | 'ref'
> {
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  /** The first and the last day to choose, as ISO days. */
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly withTime?: boolean;
}

export function DateInput({
  value,
  onChange,
  withTime = false,
  ...props
}: DateInputProps): JSX.Element {
  if (useLocale().startsWith('fa')) {
    return <JalaliInput value={value} onChange={onChange} withTime={withTime} {...props} />;
  }
  return (
    <Input
      {...props}
      type={withTime ? 'datetime-local' : 'date'}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

/** A date of the form, as `TextField` is a text of it. */
export function DateField({
  name,
  label,
  description,
  withTime = false,
}: Pick<TextFieldProps, 'name' | 'label' | 'description'> & {
  readonly withTime?: boolean;
}): JSX.Element {
  const { field } = useController({ name });
  return (
    <FormField name={name} label={label} description={description}>
      {(control) => (
        <DateInput
          {...control}
          ref={field.ref}
          withTime={withTime}
          value={typeof field.value === 'string' ? field.value : ''}
          onChange={field.onChange}
          onBlur={field.onBlur}
        />
      )}
    </FormField>
  );
}

const MIDNIGHT = '00:00';

function JalaliInput({
  value,
  onChange,
  withTime = false,
  min,
  max,
  className,
  onBlur,
  ...props
}: DateInputProps): JSX.Element {
  const t = useTranslations('admin.calendar');
  const [day = '', time = MIDNIGHT] = value.split('T');
  // What is being typed, until it is a day; the field then shows the value again.
  const [draft, setDraft] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const isAllowed = (iso: string) =>
    (min === undefined || iso >= min) && (max === undefined || iso <= max);
  const choose = (iso: string) => {
    onChange(iso === '' ? '' : withTime ? `${iso}T${time}` : iso);
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className="relative min-w-32 flex-1">
        <Input
          {...props}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          placeholder={t('placeholder')}
          // As wide as the room it has, also where a browser's own field would be as wide as its text.
          className={cn(className, 'w-full ps-10 pe-3 text-end tabular-nums')}
          value={draft ?? jalaliInputOf(day)}
          onChange={(event) => {
            const text = event.target.value;
            const iso = parseJalaliInput(text);
            setDraft(text);
            if (text.trim() === '') choose('');
            else if (iso !== null && isAllowed(iso)) choose(iso);
          }}
          onBlur={(event) => {
            setDraft(null);
            onBlur?.(event);
          }}
        />
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={props.disabled}
              aria-label={t('open')}
              className="absolute inset-y-0 end-0 my-auto"
            >
              <CalendarIcon aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" aria-label={t('open')}>
            <JalaliCalendar
              chosen={day}
              isAllowed={isAllowed}
              onChoose={(iso) => {
                setDraft(null);
                choose(iso);
                setIsOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
      {withTime ? (
        <Input
          type="time"
          aria-label={t('time')}
          className="w-28 shrink-0"
          disabled={props.disabled === true || day === ''}
          value={day === '' ? '' : time}
          onChange={(event) => {
            if (day !== '') onChange(`${day}T${event.target.value || MIDNIGHT}`);
          }}
        />
      ) : null}
    </div>
  );
}

const WEEK = 7;
const DAY_MS = 24 * 60 * 60 * 1_000;
const timeOf = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoAfter = (iso: string, days: number): string =>
  new Date(timeOf(iso) + days * DAY_MS).toISOString().slice(0, 10);
/** The browser's own day. */
const today = (): string => {
  const now = systemClock.now();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** One month, from Saturday to Friday; the arrow keys go through the days and into other months. */
function JalaliCalendar({
  chosen,
  isAllowed,
  onChoose,
}: {
  readonly chosen: string;
  readonly isAllowed: (iso: string) => boolean;
  readonly onChoose: (iso: string) => void;
}): JSX.Element {
  const t = useTranslations('admin.calendar');
  const locale = useLocale();
  const [current, setCurrent] = useState(() => (jalaliOf(chosen) === null ? today() : chosen));
  const focusNextRef = useRef(true);
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusNextRef.current) currentRef.current?.focus();
    focusNextRef.current = false;
  }, [current]);
  const shown = jalaliOf(current);
  if (shown === null) return <></>;
  const first = isoOfJalali({ ...shown, day: 1 }) ?? current;
  const length = jalaliMonthLength(shown.year, shown.month);
  // Saturday begins the week: day 6 of JavaScript's.
  const blanks = (new Date(timeOf(first)).getUTCDay() + 1) % WEEK;
  const format = (options: Intl.DateTimeFormatOptions) => {
    const made = new Intl.DateTimeFormat(locale, {
      calendar: 'persian',
      timeZone: 'UTC',
      ...options,
    });
    return (iso: string) => made.format(timeOf(iso));
  };
  const month = format({ month: 'long' });
  const year = format({ year: 'numeric' });
  const weekday = format({ weekday: 'narrow' });
  // ICU's own full Persian date begins with the year.
  const dayOfWeek = format({ weekday: 'long' });
  const longDate = format({ dateStyle: 'long' });
  const number = new Intl.NumberFormat(locale);
  const title = `${month(first)} ${year(first)}`;

  const toMonth = (by: -1 | 1) => {
    const month = shown.month + by;
    const next: JalaliDay = {
      year: shown.year + (month < 1 ? -1 : month > 12 ? 1 : 0),
      month: ((month + 11) % 12) + 1,
      day: 1,
    };
    const day = Math.min(shown.day, jalaliMonthLength(next.year, next.month));
    setCurrent(isoOfJalali({ ...next, day }) ?? current);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // The days run from right to left.
    const days = { ArrowLeft: 1, ArrowRight: -1, ArrowDown: WEEK, ArrowUp: -WEEK }[event.key];
    if (days !== undefined) {
      event.preventDefault();
      focusNextRef.current = true;
      setCurrent(isoAfter(current, days));
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      focusNextRef.current = true;
      toMonth(event.key === 'PageDown' ? 1 : -1);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('previousMonth')}
          onClick={() => {
            toMonth(-1);
          }}
        >
          <ChevronLeftIcon aria-hidden className="rtl:rotate-180" />
        </Button>
        <p aria-live="polite" className="font-medium">
          {title}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('nextMonth')}
          onClick={() => {
            toMonth(1);
          }}
        >
          <ChevronRightIcon aria-hidden className="rtl:rotate-180" />
        </Button>
      </div>
      <div
        role="group"
        aria-label={title}
        className="grid grid-cols-7 gap-0.5 text-center text-sm"
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: WEEK }, (_, index) => (
          <span key={index} aria-hidden className="py-1 text-xs text-fg-muted">
            {weekday(isoAfter(first, index - blanks))}
          </span>
        ))}
        {Array.from({ length }, (_, index) => {
          const iso = isoAfter(first, index);
          const isChosen = iso === chosen;
          return (
            <button
              key={iso}
              ref={iso === current ? currentRef : undefined}
              type="button"
              tabIndex={iso === current ? 0 : -1}
              aria-label={`${dayOfWeek(iso)} ${longDate(iso)}`}
              aria-pressed={isChosen}
              aria-disabled={!isAllowed(iso)}
              style={index === 0 ? { gridColumnStart: blanks + 1 } : undefined}
              className={cn(
                'flex size-9 items-center justify-center rounded-md tabular-nums hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-focus aria-disabled:cursor-not-allowed aria-disabled:text-fg-muted aria-disabled:opacity-50 pointer-coarse:size-11',
                iso === today() && 'font-bold text-accent',
                isChosen && 'bg-accent text-on-accent hover:bg-accent-hover',
              )}
              onClick={() => {
                if (isAllowed(iso)) onChoose(iso);
              }}
            >
              {number.format(index + 1)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
