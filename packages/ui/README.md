# @sb/ui

The design system of the admin, the editor chrome and first-party storefront pages ([UX §9](../../docs/product/04-ux-and-information-architecture.md)). Components follow shadcn/ui and are built on Radix primitives (`radix-ui`), with Tailwind CSS 4.

## Use

In the app's stylesheet, after Tailwind:

```css
@import 'tailwindcss';
@import '@sb/ui/styles.css';
```

`styles.css` defines the design tokens as CSS variables (`--sb-color-*`, radii, shadows, durations) and maps them into Tailwind's theme. It is the Tailwind preset of this repository. Colors exist only as tokens, so `bg-accent`, `text-fg-muted` and `border-danger` exist and `bg-red-500` does not. Every color has a light and a dark value (`light-dark()`); `data-theme="dark"` on an ancestor selects the dark one. Besides the full-strength colors there are soft pairs for larger areas and badges (`bg-success-soft text-on-success-soft`), and `canvas` for the page behind the cards. The stylesheet brings its fonts, Inter and Vazirmatn, as files the app serves itself. It also tells Tailwind to scan this package's components (`@source`).

Three utilities carry patterns that are not components: `surface-card` (border, radius, background and shadow of a card), `text-link` (a link with a line to itself) and `text-link-inline` (a link in a sentence).

| Component | Notes |
| --- | --- |
| `Button` | Variants `primary`, `secondary`, `ghost`, `danger`; sizes `md`, `sm`, `icon`; `asChild` styles a link instead |
| `Input`, `Label` | A label is required; a placeholder is not one |
| `NativeSelect` | The browser's own list in the look of a field, for long lists and rows of a table; `className` goes to its wrapper |
| `Checkbox`, `Radio` | Native inputs in the look of the system |
| `Select` with `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | Keyboard and screen-reader support from Radix |
| `Dialog` with `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`, `DialogClose` | Traps and restores focus; `closeLabel` names the close button |
| `ToastProvider`, `useToast` | `toast({ title, description?, tone? })`; announced to screen readers after `toastLabel` ("Notification"), in a region named by `regionLabel` (`{hotkey}` filled in); swipes towards the inline end |
| `Table` with `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption` | Semantic table; wide tables scroll inside their container |
| `TableCard` | The card around a table that is the page's content, not a part of another card; `DataTable` brings its own |
| `DataTable` | Rows with selection and opening; `endColumns` names the columns of figures, which align at the end |
| `Skeleton` | Hidden from assistive technology; mark the loading region `aria-busy` |
| `DirectionProvider` | Tells the components the text direction |
| `cn` | Joins class names; the last of conflicting utilities wins |
| `PageHeader` | The page's one `h1`, with an optional description, back link and actions |
| `SaveBar` | Sticky bar while a form has unsaved changes; its save button submits the form named by `form` |
| `ConfirmDialog` | `alertdialog` for destructive or irreversible actions; `typeToConfirm` asks the user to type a value first; `pending` disables it while the action runs |
| `EmptyState`, `LoadingState`, `Banner` | Empty lists with a next step; a busy region with a label; a message with tone `info`, `warning` or `danger` (the last is an alert) |
| `Form`, `FormField`, `TextField`, `SelectField` | React Hook Form bound to a schema through a resolver: each field shows its label, help and error and sets `aria-invalid` and `aria-describedby`. `describeError` turns an error into words from the catalog |
| `DropdownMenu…`, `Drawer…`, `Badge` | Menus (Radix); a dialog that slides in from the inline start, for the navigation on narrow screens; a short status in a tone |

## Rules

- Components contain no text: labels arrive as props from the caller's message catalog. This package depends on nothing else in the workspace (a dependency rule enforces it).
- Logical properties only: `ms-`, `pe-`, `start-`, `text-start`, `border-e`. ESLint rejects the physical ones.
- Touch targets are at least 44 px on touch screens (`pointer-coarse:`), focus is always visible, and motion stops when the user prefers reduced motion.
- A new pattern is added here, not inline in a screen (engineering standards §7.1). The shared composites (page header, save bar, empty state, form fields) arrive with P1.8.4.

`pnpm --filter @sb/ui test` runs the component tests in jsdom with an 80% coverage floor.
