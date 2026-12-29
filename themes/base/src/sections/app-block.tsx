import { AppBlock, defineSection, editable, editableAttributes, s } from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

/**
 * A block of an app that the store has, such as a size guide or reviews of another service, in a
 * sandboxed frame apart from the page (storefront §15; ADR-030). Nothing until one is chosen.
 */
export const appBlockSection = defineSection({
  type: 'app-block',
  name: 'sections.appBlock.name',
  category: 'advanced',
  maxPerTemplate: 5,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    block: s.appBlock({ label: 'settings.appBlock', info: 'settings.appBlockInfo' }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.appBlock.name' }],
  Component: ({ settings }) =>
    settings.block === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          {settings.heading === null ? null : (
            <div className="section__header">
              <h2 {...editable('heading')}>{settings.heading}</h2>
            </div>
          )}
          <AppBlock block={settings.block} />
        </div>
      </section>
    ),
});
