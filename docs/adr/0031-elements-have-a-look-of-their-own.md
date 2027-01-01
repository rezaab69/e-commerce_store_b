# ADR-031: What a merchant sets on one element belongs to the platform, not to the theme

- **Status:** Accepted
- **Date:** 2026-12-31
- **Relates to:** [ADR-028](0028-partner-themes-are-reviewed-and-built-in.md), THM-004, THM-006, THM-012, THM-020, NFR-SCAL-06, NFR-I18N-02

## Context

A theme declares the settings of its sections, and the editor builds its forms from them (storefront §4, §12). Merchants also want what no theme can foresee: more space above this section, a smaller heading on phones only, a border around one card, an image that is rounded, a picture that comes in as the page is scrolled to it. If every theme had to offer these as settings, each section would carry some fifty settings times three screens, every theme would do it a little differently, and the themes of partners would not have it at all.

Custom CSS (THM-012) covers it for people who write CSS, with selectors that rest on a theme's class names.

## Decision

1. **A section and a block may carry `style` and `locked`** in the template document, beside `settings`. They are optional members of `schemaVersion` 1: a document without them is what it was, and no migration is needed.
2. **The platform owns the vocabulary.** `@sb/theme-sdk/document` lists every property with the kind and the bounds of its value (`element-style.ts`). The API refuses anything else, the storefront's rendering drops it, and the editor builds its fields from the same list. A value never becomes CSS without having been read and checked, so a document cannot carry a script, an address or a selector into a page. CSS of the element's own goes through the checks of the store's custom CSS.
3. **Four states:** `base` for every screen, `tablet` (up to 1023 px) and `mobile` (up to 767 px) for what differs there, and `hover`. A narrower state stores its differences only.
4. **Parts** are reached by what every theme has (`@headings`, `@text`, `@buttons`, `@images`, `@cards`) and by the settings a theme marks as `editable`.
5. **The runtime writes the CSS**, with selectors on attributes that it puts on the frame of each section and block. A theme needs no change and cannot tell. The selectors count for more than a theme's classes, without `!important`.
6. **Colors may name a color of the theme** (`theme:colorAccent`), so that they follow the look of the store.
7. **Pages without a style are unchanged:** no attribute, no stylesheet and no script more than before. Only a page with an entrance animation loads the script that waits for scrolling, and with "reduce motion" nothing moves.

## Alternatives considered

- **Settings in each theme.** See the context: large manifests, no consistency, nothing for partners' themes.
- **Inline `style` attributes.** They know neither screens nor the pointer, and lose their place in the cascade below the merchant's custom CSS.
- **Free CSS written by the editor.** The editor would have to parse it again to show its fields, and the checks would be those of a language instead of a list.
- **Free positioning on a canvas**, with coordinates for every element. It breaks on every screen but the one it was made on, and from right to left. Elements move by an offset from where the layout puts them, and by their order.

## Consequences

- Every theme, also one of a partner, has the style fields, the handles on the canvas and copying of a look, from the day it is installed.
- A look survives an update of the theme and, for the parts with `@`, a change of theme for sections that are saved and inserted again. What was set on a part that a new version no longer marks is kept and has no effect.
- The names and meanings of the properties are a public format from now on: properties can be added, not taken away or changed.
- A merchant can make a page ugly, or text hard to read. The editor warns about contrast in the theme's settings; it does not for single elements.
- The document grows. The limits of NFR-SCAL-06 on its size hold as before.

## Revisit when

- themes need to forbid styling of a section, or
- container queries are to replace the two breakpoints.
