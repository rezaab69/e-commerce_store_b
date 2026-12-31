// Which option of a product is its color and which its size, and what a color's name looks like. A
// merchant names both as they like, in the language of the store, so these are words to compare with, not
// text to show; the theme setting `swatches` adds the store's own names.

/** One spelling for comparing: case, spaces and half-spaces aside, Arabic letters as Persian ones. */
const plain = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\u064A/gu, '\u06CC')
    .replace(/\u0643/gu, '\u06A9')
    .replace(/[\s\u200C_-]+/gu, ' ')
    .trim();

const COLOR_OPTIONS: ReadonlySet<string> = new Set(
  ['color', 'colour', 'shade', 'رنگ', 'رنگ بندی', 'farbe', 'couleur', 'لون', 'اللون'].map(plain),
);
const SIZE_OPTIONS: ReadonlySet<string> = new Set(
  ['size', 'سایز', 'سایزبندی', 'سایز بندی', 'اندازه', 'größe', 'taille', 'مقاس', 'المقاس'].map(
    plain,
  ),
);

export const isColorOption = (name: string): boolean => COLOR_OPTIONS.has(plain(name));
export const isSizeOption = (name: string): boolean => SIZE_OPTIONS.has(plain(name));

/** The names clothes come in most often, in English and Persian. */
const KNOWN: readonly (readonly [hex: string, ...names: string[]])[] = [
  ['#1c1a1c', 'black', 'jet', 'مشکی', 'سیاه'],
  ['#ffffff', 'white', 'سفید'],
  ['#f5eee2', 'ivory', 'off white', 'ecru', 'عاجی', 'شیری', 'استخوانی'],
  ['#ead9bd', 'cream', 'oat', 'کرم', 'کرمی'],
  ['#d5b894', 'beige', 'sand', 'nude', 'بژ', 'نودی', 'خاکی روشن'],
  ['#d9bf9c', 'champagne', 'شامپاینی'],
  ['#b58457', 'camel', 'tan', 'شتری', 'عسلی'],
  ['#6b4632', 'brown', 'chocolate', 'قهوه ای', 'شکلاتی'],
  ['#9a9a9c', 'grey', 'gray', 'طوسی', 'خاکستری'],
  ['#4a4b50', 'charcoal', 'anthracite', 'نوک مدادی', 'ذغالی', 'دودی'],
  ['#c4c7cb', 'silver', 'نقره ای'],
  ['#c79a4b', 'gold', 'golden', 'طلایی'],
  ['#c1272d', 'red', 'قرمز'],
  ['#7a1f2f', 'burgundy', 'wine', 'maroon', 'زرشکی', 'شرابی', 'آلبالویی'],
  ['#8c4450', 'rosewood'],
  ['#e8a3b3', 'pink', 'rose', 'صورتی'],
  ['#c6718a', 'dusty pink', 'dusty rose', 'گلبهی', 'کالباسی'],
  ['#d6247b', 'fuchsia', 'magenta', 'سرخابی'],
  ['#e8735a', 'coral', 'salmon', 'مرجانی'],
  ['#e37f2e', 'orange', 'نارنجی'],
  ['#b5532f', 'rust', 'terracotta', 'آجری', 'مسی'],
  ['#f0c63f', 'yellow', 'زرد'],
  ['#c99a2e', 'mustard', 'خردلی'],
  ['#2f7d4f', 'green', 'سبز'],
  ['#7f8d6f', 'sage', 'سبز سدری', 'مریم گلی'],
  ['#5c6137', 'olive', 'khaki', 'زیتونی', 'خاکی'],
  ['#15604b', 'emerald', 'یشمی', 'زمردی'],
  ['#9fd6c2', 'mint', 'نعنایی'],
  ['#1f8a8c', 'teal', 'turquoise', 'فیروزه ای', 'سبزآبی'],
  ['#2c5fa8', 'blue', 'آبی'],
  ['#a9c9e4', 'light blue', 'sky blue', 'baby blue', 'آبی روشن', 'آبی آسمانی'],
  ['#1e2a4a', 'navy', 'navy blue', 'سرمه ای'],
  ['#4b6584', 'denim', 'jean', 'جین'],
  ['#6b3f86', 'purple', 'violet', 'بنفش'],
  ['#b9a3d6', 'lilac', 'lavender', 'یاسی'],
];

export type Swatches = ReadonlyMap<string, string>;

const COMMON: Swatches = new Map(
  KNOWN.flatMap(([hex, ...names]) => names.map((name) => [plain(name), hex] as const)),
);

/** The store's own colors, one in each line as `Name = #hex`; a line that says anything else is none. */
export function parseSwatches(text: string | null | undefined): Swatches {
  return new Map(
    (text ?? '').split(/\r?\n/u).flatMap((line) => {
      const [name = '', hex = ''] = line.split('=').map((part) => part.trim());
      return name !== '' && /^#[0-9a-f]{6}$/iu.test(hex)
        ? [[plain(name), hex.toLowerCase()] as const]
        : [];
    }),
  );
}

/** How a color of that name looks; `null` for a name nobody told. */
export function swatchOf(name: string, own: Swatches): string | null {
  const key = plain(name);
  return own.get(key) ?? COMMON.get(key) ?? null;
}
