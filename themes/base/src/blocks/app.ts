import { defineBlock, s } from '@sb/theme-sdk';

/** A block of an app that the store has, beside what the product page says itself (ADR-030). */
export const appBlock = defineBlock({
  type: 'app',
  name: 'blocks.app.name',
  settings: {
    block: s.appBlock({ label: 'settings.appBlock', info: 'settings.appBlockInfo' }),
  },
});
