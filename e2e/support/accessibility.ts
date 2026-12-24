import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** The WCAG 2.2 level AA rules (NFR-A11Y-01, UX §10). */
const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * The automated accessibility check every screen gets (engineering standards §7.3): no axe
 * violation of WCAG 2.2 AA on the page as it is now, but for what `except` selects.
 */
export async function expectAccessible(page: Page, except?: string): Promise<void> {
  const axe = new AxeBuilder({ page })
    .withTags(WCAG_AA)
    // The development servers' own overlays are not part of the product.
    .exclude('nextjs-portal');
  if (except !== undefined) axe.exclude(except);
  const { violations } = await axe.analyze();
  expect(
    violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map((node) => node.target),
    })),
  ).toEqual([]);
}
