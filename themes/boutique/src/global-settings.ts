// The theme's global settings: the base theme's in this theme's own look, and what a store of clothes
// decides about its cards. Apart from the theme, so that a card can name their type.
import { settingsWith } from '@sb/theme-base/kit';
import { s } from '@sb/theme-sdk';

export const settings = {
  ...settingsWith({
    colorBackground: '#fffdfb',
    colorSurface: '#f6efe9',
    colorText: '#2a2024',
    colorAccent: '#2a2024',
    colorAccentText: '#fffdfb',
    fontBody: 'dm-sans',
    fontHeading: 'playfair-display',
    headingWeight: '400',
    headingScale: 1.3,
    pageWidth: 90,
    sectionSpacing: 64,
    radius: 0,
    buttonCase: 'uppercase',
    buttonWeight: '400',
  }),
  cardShape: s.segmented({
    label: 'settings.cardShape',
    group: 'cards',
    options: [
      { value: 'tall', label: 'settings.cardShapes.tall' },
      { value: 'square', label: 'settings.cardShapes.square' },
    ],
    default: 'tall',
  }),
  quickAdd: s.checkbox({
    label: 'settings.quickAdd',
    info: 'settings.quickAddInfo',
    group: 'cards',
    default: true,
  }),
  wishlist: s.checkbox({
    label: 'settings.wishlist',
    info: 'settings.wishlistInfo',
    group: 'cards',
    default: true,
  }),
  swatches: s.textarea({
    label: 'settings.swatches',
    info: 'settings.swatchesInfo',
    group: 'cards',
    maxLength: 3_000,
  }),
};
