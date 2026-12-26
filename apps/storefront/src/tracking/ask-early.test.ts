// @vitest-environment jsdom
// The lines that show the question before the page's scripts decide as `isOpen` does, always.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { askEarlyScript, QUESTION_ID } from './ask-early.ts';
import { cookieOfChoice, isOpen, OPT_IN_ZONES, type Tracking } from './consent.ts';
import { visitor } from './visitor.ts';

const CHOICE = { id: '0193a9c4-1a2b-4c3d-8e4f-0000000000e1', analytics: true, marketing: false };
const ZONES = [
  ...OPT_IN_ZONES,
  'Europe/Berlin',
  'Atlantic/Reykjavik',
  'Asia/Tehran',
  'America/New_York',
  'US/Pacific',
  'UTC',
  undefined,
];

function browserOf(timeZone: string | undefined, refusesAll = false): void {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone,
  } as Intl.ResolvedDateTimeFormatOptions);
  Object.defineProperty(navigator, 'globalPrivacyControl', {
    value: refusesAll,
    configurable: true,
  });
}

/** Runs the lines beside the question, as the page does. */
function ask(mode: Tracking['consent']): HTMLElement {
  document.body.innerHTML = `<section id="${QUESTION_ID}" hidden><p></p><button value="all"></button><button value="choose"></button></section>`;
  // jsdom gives a script element an `Intl` of its own, which the test could not set.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- the page's own lines
  new Function(askEarlyScript(mode))();
  const question = document.getElementById(QUESTION_ID);
  if (question === null) throw new Error('no question');
  return question;
}

const clear = () => {
  document.cookie = 'sb_consent=; Max-Age=0; Path=/';
};
beforeEach(clear);
afterEach(() => {
  vi.restoreAllMocks();
  clear();
});

describe('the question of the first paint (P6.5.1)', () => {
  it.each(['where_required', 'everywhere'] as const)('is shown as the rules say: %s', (mode) => {
    const shown: boolean[] = [];
    for (const zone of ZONES) {
      browserOf(zone);
      expect([zone, !ask(mode).hidden]).toEqual([zone, isOpen(mode, visitor())]);
      shown.push(!ask(mode).hidden);
    }
    // Both answers were there to agree on.
    expect(new Set(shown).size).toBe(mode === 'everywhere' ? 1 : 2);
  });

  it('is not shown to who answered it, or whose browser refuses', () => {
    browserOf('Europe/Berlin', true);
    expect(ask('everywhere').hidden).toBe(true);

    browserOf('Europe/Berlin');
    for (const [cookie, isHidden] of [
      [cookieOfChoice(CHOICE), true],
      [cookieOfChoice(CHOICE).replace('1.', '0.'), false],
      ['nonsense', false],
    ] as const) {
      document.cookie = `sb_consent=${cookie}; Path=/`;
      expect([cookie, ask('everywhere').hidden]).toEqual([cookie, isHidden]);
      expect(isOpen('everywhere', visitor())).toBe(!isHidden);
    }
  });

  it('keeps an answer given before the page’s scripts run', () => {
    browserOf('Europe/Berlin');
    const question = ask('everywhere');
    question.querySelector('p')?.click();
    expect(question.dataset.pressed).toBeUndefined();
    question.querySelector<HTMLElement>('[value=choose]')?.click();
    expect([question.dataset.pressed, question.hidden]).toEqual(['choose', false]);
    question.querySelector<HTMLElement>('[value=all]')?.click();
    expect([question.dataset.pressed, question.hidden]).toEqual(['all', true]);
  });
});
