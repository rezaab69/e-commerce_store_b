# Accessibility statement (draft)

The text that is published at launch (P7.6.6). It may be published only after the manual audit below; until then nothing here is a claim.

> We want everybody to be able to shop in, and to run, a store on this platform. The admin, the checkout and the themes we make aim to meet WCAG 2.2 at level AA. We test every page by machine on each change, with keyboard-only journeys, and by people with assistive technology before each major release.
>
> Merchants choose their own texts, pictures, colors and custom HTML, which can fall short of this; the editor warns them of weak contrast and asks for descriptions of pictures.
>
> **Known problems:** *[from the audit]*. **If something does not work for you,** write to *[address]*; we answer within *[days]*.

## What is tested by machine

| What | Where |
| --- | --- |
| axe on every template of each theme, the checkout, the account pages, and the admin's and the console's journeys, on desktop and mobile | `e2e/` |
| A journey by keyboard alone, from a product to the checkout | P3-WP10 |
| Contrast of every style preset | `packages/theme-sdk` |
| Right-to-left layouts | Lint rule for logical CSS, visual baselines in both directions |

Machines find perhaps a third of real problems.

## What people still have to do

- [ ] The admin's main journeys (sign-up, a product, an order, a refund, the theme editor) with NVDA and Firefox, and VoiceOver and Safari
- [ ] A purchase from the home page to the confirmation in each theme with the same, and with TalkBack and Chrome
- [ ] The same at 200% and 400% zoom, with the keyboard alone, and with reduced motion
- [ ] The same in Persian, right to left, with a Persian voice
- [ ] Every problem recorded with its criterion of WCAG, and those of levels A and AA corrected
