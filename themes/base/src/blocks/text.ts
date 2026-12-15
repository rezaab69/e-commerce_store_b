import { defineBlock, s } from '@sb/theme-sdk';

/** A heading and formatted text, in the footer and on the product page. */
export const textBlock = defineBlock({
  type: 'text',
  name: 'blocks.text.name',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    body: s.richtext({ label: 'settings.text', maxLength: 2_000 }),
  },
});
