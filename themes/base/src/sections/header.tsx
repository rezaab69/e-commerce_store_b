import { defineSection, Image, s } from '@sb/theme-sdk';

/** The header group's section: the store's logo; the menu, search and cart arrive in P3-WP5. */
export const header = defineSection({
  type: 'header',
  name: 'sections.header.name',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: {
    logo: s.image({ label: 'sections.header.settings.logo', group: 'brand' }),
    logoWidth: s.range({
      label: 'sections.header.settings.logoWidth',
      group: 'brand',
      min: 40,
      max: 320,
      step: 10,
      unit: 'px',
      default: 120,
    }),
    sticky: s.checkbox({ label: 'sections.header.settings.sticky', default: true }),
  },
  Component: ({ settings }) => (
    <header data-sticky={settings.sticky ? '' : undefined}>
      <Image image={settings.logo} sizes={`${String(settings.logoWidth)}px`} priority />
    </header>
  ),
});
