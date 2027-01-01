// What the build makes of a catalog under `?editor` (`admin-texts.ts`).
declare module '*?editor' {
  import type { Messages } from '@sb/i18n';

  const groups: Partial<Messages['admin']['editor']>;
  // eslint-disable-next-line no-restricted-exports -- as a JSON module is
  export default groups;
}
