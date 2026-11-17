# @sb/ui

The design system of the admin, the editor chrome and first-party storefront pages ([UX §9](../../docs/product/04-ux-and-information-architecture.md)). Components follow shadcn/ui and are built on Radix primitives (`radix-ui`), with Tailwind CSS 4.

## Use

In the app's stylesheet, after Tailwind:

```css
@import 'tailwindcss';
@import '@sb/ui/styles.css';
```

`styles.css` defines the design tokens as CSS variables (`--sb-color-*`, radii, shadows, durations) and maps them into Tailwind's theme. It is the Tailwind preset of this repository. Colors exist only as tokens, so `bg-accent`, `text-fg-muted` and `border-danger` exist and `bg-red-500` does not. Every color has a light and a dark value (`light-dark()`); `data-theme="dark"` on an ancestor selects the dark one. The stylesheet also tells Tailwind to scan this package's components (`@source`).

| Component | Notes |
| --- | --- |
| `Button` | Variants `primary`, `secondary`, `ghost`, `danger`; sizes `md`, `sm`, `icon`; `asChild` styles a link instead |
| `Input`, `Label` | A label is required; a placeholder is not one |
| `Select` with `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | Keyboard and screen-reader support from Radix |
| `Dialog` with `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `DialogClose` | Traps and restores focus; `closeLabel` names the close button |
| `ToastProvider`, `useToast` | `toast({ title, description?, tone? })`; announced to screen readers; swipes towards the inline end |
| `Table` with `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption` | Semantic table; wide tables scroll inside their container |
| `Skeleton` | Hidden from assistive technology; mark the loading region `aria-busy` |
| `DirectionProvider` | Tells the components the text direction |
| `cn` | Joins class names; the last of conflicting utilities wins |

## Rules

- Components contain no text: labels arrive as props from the caller's message catalog. This package depends on nothing else in the workspace (a dependency rule enforces it).
- Logical properties only: `ms-`, `pe-`, `start-`, `text-start`, `border-e`. ESLint rejects the physical ones.
- Touch targets are at least 44 px on touch screens (`pointer-coarse:`), focus is always visible, and motion stops when the user prefers reduced motion.
- A new pattern is added here, not inline in a screen (engineering standards §7.1). The shared composites (page header, save bar, empty state, form fields) arrive with P1.8.4.

`pnpm --filter @sb/ui test` runs the component tests in jsdom with an 80% coverage floor.
