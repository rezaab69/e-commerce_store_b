// A theme's demo (THM-001; P5.8.4), which the admin's theme catalog frames: one of the pages below in
// one of the theme's looks, rendered from the SDK's sample store as the playground does. Unlike the
// playground it answers in production too, so it shows a few finished pages and takes no other
// parameter: `/demo/<theme>/<locale>/<style>/<template>` on the stores domain itself.
import { THEME_DEMO_TEMPLATES, type ThemeDemoTemplate } from '@sb/theme-sdk/document';

import { loadPlayground, type Playground } from './playground.tsx';

export interface DemoParams {
  readonly theme: string;
  readonly locale: string;
  readonly style: string;
  readonly template: string;
}

export interface Demo {
  readonly playground: Playground;
  readonly templateKey: ThemeDemoTemplate;
}

export async function loadDemo({
  theme,
  locale,
  style,
  template,
}: DemoParams): Promise<Demo | null> {
  const templateKey = THEME_DEMO_TEMPLATES.find((key) => key === template);
  const playground = templateKey === undefined ? null : await loadPlayground(theme, locale, style);
  // A language of the theme, not a pseudo-locale of its tests.
  if (playground === null || templateKey === undefined) return null;
  return Object.hasOwn(playground.theme.locales, locale) ? { playground, templateKey } : null;
}
