// P5-WP3 Verify (NFR-PERF-08): how soon the editor's preview shows a change, from the merchant's
// input to the frame painted with it: at most 150 ms for what the browser can show itself, and
// 800 ms at the 95th percentile for what the server renders. The admin and the storefront are the
// built ones; the preview is a frame of another origin, as merchants have it.
import { writeFileSync } from 'node:fs';

import { expect, type Frame, type Page, test } from '@playwright/test';

import { openEditor } from '../support/editor.ts';
import { ADMIN_URL, STORES_PORT } from '../support/urls.ts';
import { QUALITY_DIR } from './store.ts';

/** NFR-PERF-08. */
const BUDGET_MS = { instant: 150, server: 800 } as const;
/** Enough for a 95th percentile that one slow sample does not decide. */
const SAMPLES = 40;

test.use({
  viewport: { width: 1440, height: 900 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
  // A trace takes a snapshot of both pages at every step, which would be measured with them.
  trace: 'off',
});

/** When the last input event came, by the clock both frames share. */
interface Clock {
  __inputAt?: number;
}

async function watchInput(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const type of ['input', 'change']) {
      window.addEventListener(
        type,
        (event) => {
          (window as Clock).__inputAt = performance.timeOrigin + event.timeStamp;
        },
        { capture: true },
      );
    }
  });
}

/** Resolves to the time of the first frame painted once an attribute, the opacity or the text is so. */
function shownAt(
  frame: Frame,
  selector: string,
  attribute: string | null,
  value: string,
): Promise<number> {
  return frame.evaluate(
    ([of, name, wanted]) =>
      new Promise<number>((resolve) => {
        const holds = () => {
          const element = document.querySelector<HTMLElement>(of);
          const now =
            name === null
              ? element?.textContent
              : name === 'opacity'
                ? element?.style.opacity
                : element?.getAttribute(name);
          return now === wanted;
        };
        const painted = () => {
          // The callback of a frame runs before it is painted; a task after it, once it has been.
          requestAnimationFrame(() => {
            setTimeout(() => {
              resolve(performance.timeOrigin + performance.now());
            });
          });
        };
        if (holds()) {
          painted();
          return;
        }
        const observer = new MutationObserver(() => {
          if (!holds()) return;
          observer.disconnect();
          painted();
        });
        observer.observe(document.documentElement, {
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
      }),
    [selector, attribute, value] as const,
  );
}

function percentile(samples: readonly number[], share: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * share) - 1] ?? Number.NaN);
}

function summary(samples: readonly number[]) {
  return {
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    max: percentile(samples, 1),
  };
}

test('the editor’s preview shows changes in time (NFR-PERF-08)', async ({ page }, info) => {
  test.setTimeout(180_000);
  // The built admin expects stores on HTTPS; the image tells it otherwise the same way.
  await page.route(`${ADMIN_URL}/config.js`, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `globalThis.SB_ADMIN_CONFIG = { VITE_STOREFRONT_URL: 'http://{domain}:${STORES_PORT}' };`,
    }),
  );
  const { structure, inspector, sectionOf } = await openEditor(page, info, 'time');
  await structure.getByRole('button', { name: 'Image banner', exact: true }).click();
  await expect(sectionOf('index', 'hero').locator('.hero')).toBeVisible();
  await watchInput(page);
  const frame = page.frames().find((it) => it.url().includes('preview='));
  if (frame === undefined) throw new Error('No preview');

  /** From the input that `act` makes to the frame that shows it. */
  const measure = async (
    selector: string,
    attribute: string | null,
    value: string,
    act: () => Promise<void>,
  ): Promise<number> => {
    const shown = shownAt(frame, selector, attribute, value);
    await act();
    const at = await shown;
    return at - (await page.evaluate(() => (window as Clock).__inputAt ?? Number.NaN));
  };

  const instant: number[] = [];
  const heading = inspector.getByRole('textbox', { name: 'Heading' });
  await heading.click();
  let typed = '';
  for (let turn = 0; turn < SAMPLES; turn += 1) {
    const letter = 'candles '[turn % 8] ?? 'x';
    typed += letter;
    // Among them are those typed while the server renders what was saved in a pause.
    if (turn % 4 === 3) await page.waitForTimeout(300);
    instant.push(await measure('.hero h2', null, typed, () => page.keyboard.press(letter)));
  }

  // Choices are saved at once; a slider once it pauses, which counts.
  const choices: number[] = [];
  const pauses: number[] = [];
  const overlay = inspector.getByRole('slider', { name: 'Image overlay opacity' });
  let opacity = 40;
  for (let turn = 0; turn < SAMPLES / 2; turn += 1) {
    const [name, height] = turn % 2 === 0 ? ['Large', 'large'] : ['Small', 'small'];
    choices.push(
      await measure('.hero', 'data-height', height, () =>
        inspector.getByRole('radio', { name }).check({ force: true }),
      ),
    );
    opacity += turn % 2 === 0 ? 10 : -10;
    pauses.push(
      await measure('.hero__overlay', 'opacity', String(opacity / 100), () =>
        overlay.press(turn % 2 === 0 ? 'ArrowRight' : 'ArrowLeft'),
      ),
    );
  }

  const server = [...choices, ...pauses];
  const timings = {
    samples: SAMPLES,
    instant: summary(instant),
    server: summary(server),
    choices: summary(choices),
    pauses: summary(pauses),
  };
  writeFileSync(`${QUALITY_DIR}editor-timings.json`, `${JSON.stringify(timings, null, 2)}\n`);
  // eslint-disable-next-line no-console -- the measurement, for the job's log
  console.log('Preview timings in ms:', JSON.stringify(timings));
  expect(timings.instant.p95).toBeLessThanOrEqual(BUDGET_MS.instant);
  expect(timings.server.p95).toBeLessThanOrEqual(BUDGET_MS.server);
});
