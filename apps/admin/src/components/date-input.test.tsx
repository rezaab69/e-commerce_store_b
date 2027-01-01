import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type JSX, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '../i18n/locale-provider.tsx';
import { loadLanguage } from '../i18n/locales.ts';
import { DateInput } from './date-input.tsx';

function Example({
  initial,
  onValue,
  ...props
}: {
  readonly initial: string;
  readonly onValue: (value: string) => void;
  readonly withTime?: boolean;
  readonly max?: string;
}): JSX.Element {
  const [value, setValue] = useState(initial);
  return (
    <DateInput
      {...props}
      aria-label="Day"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue(next);
      }}
    />
  );
}

const setup = async (
  locale: 'en' | 'fa',
  props: { initial: string; withTime?: boolean; max?: string },
) => {
  const language = await loadLanguage(locale);
  const onValue = vi.fn<(value: string) => void>();
  render(
    <LocaleProvider initial={language}>
      <Example {...props} onValue={onValue} />
    </LocaleProvider>,
  );
  return { field: await screen.findByLabelText('Day'), onValue, user: userEvent.setup() };
};

describe('a day to fill in', () => {
  it('is the browser’s own field outside Persian', async () => {
    const { field } = await setup('en', { initial: '2027-01-01' });
    expect(field).toHaveProperty('type', 'date');
    expect(field).toHaveProperty('value', '2027-01-01');
  });

  it('is typed in the Persian calendar, and kept as an ISO day', async () => {
    const { field, onValue, user } = await setup('fa', { initial: '2027-01-01' });
    expect(field).toHaveProperty('value', '۱۴۰۵/۱۰/۱۱');
    await user.clear(field);
    expect(onValue).toHaveBeenLastCalledWith('');
    await user.type(field, '1405/12/29');
    expect(onValue).toHaveBeenLastCalledWith('2027-03-20');
    await user.type(field, '9');
    await user.tab();
    // What is no day is not kept.
    expect(field).toHaveProperty('value', '۱۴۰۵/۱۲/۲۹');
  });

  it('is picked from a month, by pointer and by key, up to the last day allowed', async () => {
    const { field, onValue, user } = await setup('fa', {
      initial: '2027-01-01T18:30',
      withTime: true,
      max: '2027-01-05',
    });
    await user.click(screen.getByRole('button', { name: 'انتخاب تاریخ' }));
    const day = (name: RegExp) => screen.getByRole('button', { name });
    expect(day(/^جمعه ۱۱ دی ۱۴۰۵/u).getAttribute('aria-pressed')).toBe('true');
    expect(day(/۱۶ دی/u).getAttribute('aria-disabled')).toBe('true');
    await user.click(day(/۱۶ دی/u));
    expect(onValue).not.toHaveBeenCalled();
    day(/۱۱ دی/u).focus();
    // The next day is to the left.
    await user.keyboard('{ArrowLeft}{Enter}');
    expect(onValue).toHaveBeenLastCalledWith('2027-01-02T18:30');
    expect(field).toHaveProperty('value', '۱۴۰۵/۱۰/۱۲');
  });
});
