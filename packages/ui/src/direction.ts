import { Direction } from 'radix-ui';

/**
 * Tells the components the text direction (`dir="rtl"` or `"ltr"`), which they cannot read from
 * the document: keyboard navigation in lists and the swipe direction of toasts follow it.
 */
export const DirectionProvider = Direction.Provider;
