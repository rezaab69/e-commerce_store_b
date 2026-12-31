// The sample store of themes for clothing (P5-WP10): a boutique with eight pieces, drawn here as flat
// shapes, so that a theme's demo shows what it is for without a photograph of anyone. In English and
// Persian, as the catalog of themes is read in both.
import { type Money, money } from '@sb/core';

import type {
  RichTextHtml,
  StorefrontArticle,
  StorefrontCollection,
  StorefrontImage,
  StorefrontMenu,
  StorefrontProduct,
  StorefrontReview,
} from '../data/types.ts';
import { sampleImage, type SampleStore } from './sample.ts';

const UPDATED_AT = '2026-12-01T12:00:00.000Z';
const SEO = { title: null, description: null } as const;

/** An identifier of the store's own: `kind` keeps each sort of thing apart. */
const idOf = (prefix: string, kind: string, n: number): string =>
  `${prefix}_01jcz7m3k8e4rt5v6w7x8${kind}${String(n).padStart(4, '0')}`;

const html = (value: string) => value as RichTextHtml;
const usd = (amount: number): Money => money(amount, 'USD');

/** One text in each language of the sample. */
interface Words {
  readonly en: string;
  readonly fa: string;
}
type Language = keyof Words;

// Drawing. A piece is drawn on a sheet of 600 by 800 in its own color, `c`; folds and seams are
// lines over it, dark or light, so that one drawing serves every color.

interface Piece {
  readonly shape: string;
  /** Lines over the piece: folds, seams, a belt. */
  readonly lines: string;
  /** What stands beside the shape in its color: straps, a handle. */
  readonly extra?: string;
  readonly hanger: boolean;
}

const PIECES = {
  dress: {
    shape:
      'M250 214C266 236 284 249 300 252C316 249 334 236 350 214C358 262 354 316 345 360C365 468 394 588 412 694C342 716 258 716 188 694C206 588 235 468 255 360C246 316 242 262 250 214Z',
    extra:
      '<path d="M260 118C254 152 250 184 251 218M340 118C346 152 350 184 349 218" fill="none" stroke="C" stroke-width="7"/>',
    lines:
      'M255 360C284 370 316 370 345 360M284 384C276 484 258 600 244 702M318 384C326 492 342 604 356 702M300 384C300 500 298 610 300 710',
    hanger: true,
  },
  coat: {
    shape:
      'M240 160C270 150 330 150 360 160C392 170 412 188 420 208L470 470L426 484L396 336L404 700C336 712 264 712 196 700L204 336L174 484L130 470L180 208C188 188 208 170 240 160Z',
    lines:
      'M262 154L232 236L264 250L300 344L336 250L368 236L338 154M300 344L300 706M202 404L398 404M201 430L399 430M322 456L322 456M322 520L322 520M226 520L272 520M328 580L374 580',
    hanger: true,
  },
  blouse: {
    shape:
      'M252 188C272 212 328 212 348 188C382 194 402 208 412 228C452 252 478 334 470 408C454 426 428 428 410 416C406 380 398 348 388 322C386 402 390 474 394 546C332 562 268 562 206 546C210 474 214 402 212 322C202 348 194 380 190 416C172 428 146 426 130 408C122 334 148 252 188 228C198 208 218 194 252 188Z',
    lines:
      'M300 212L300 552M412 228C396 254 390 290 388 322M188 228C204 254 210 290 212 322M300 226C276 206 252 214 256 238C260 258 286 246 300 226C324 206 348 214 344 238C340 258 314 246 300 226M296 236C286 268 276 292 262 312M304 236C314 268 324 292 338 312',
    hanger: true,
  },
  trousers: {
    shape:
      'M220 160L380 160L386 214C396 376 416 556 426 712L316 712C312 566 306 446 300 362C294 446 288 566 284 712L174 712C184 556 204 376 214 214Z',
    lines:
      'M216 194L384 194M300 194L300 362M256 214C246 380 236 560 230 708M344 214C354 380 364 560 370 708M232 214L222 262M368 214L378 262',
    hanger: true,
  },
  skirt: {
    shape:
      'M228 180L372 180L377 214C404 356 434 500 452 640C356 668 244 668 148 640C166 500 196 356 223 214Z',
    lines:
      'M223 214L377 214M246 214C228 360 206 506 192 650M268 214C256 366 242 516 236 658M290 214C286 370 280 520 280 662M312 214C318 370 324 520 326 660M334 214C346 366 362 512 372 656M356 214C374 360 398 504 414 648',
    hanger: true,
  },
  knit: {
    shape:
      'M246 196C272 222 328 222 354 196C392 204 414 220 424 242L476 504L420 518L396 376L398 566C334 576 266 576 202 566L204 376L180 518L124 504L176 242C186 220 208 204 246 196Z',
    lines:
      'M203 534C268 544 332 544 397 534M416 488L470 474M184 488L130 474M424 242C404 280 396 326 396 376M176 242C196 280 204 326 204 376M262 232L262 530M282 238L282 536M318 238L318 536M338 232L338 530',
    hanger: true,
  },
  bag: {
    shape:
      'M176 344C178 330 188 322 202 322L398 322C412 322 422 330 424 344L452 618C454 636 444 646 428 648C344 658 256 658 172 648C156 646 146 636 148 618Z',
    extra:
      '<path d="M228 330C222 180 378 180 372 330" fill="none" stroke="C" stroke-width="16" stroke-linecap="round"/>',
    lines: 'M174 366C258 378 342 378 426 366M282 372L282 430L318 430L318 372M164 500L436 500',
    hanger: false,
  },
  hoops: {
    shape: '',
    extra:
      '<g fill="none" stroke="C" stroke-width="15"><circle cx="214" cy="420" r="68"/><circle cx="386" cy="420" r="68"/></g><g fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="5"><path d="M154 396A64 64 0 0 1 198 358M326 396A64 64 0 0 1 370 358"/></g><g fill="C"><circle cx="214" cy="342" r="11"/><circle cx="386" cy="342" r="11"/></g>',
    lines: '',
    hanger: false,
  },
} as const satisfies Readonly<Record<string, Piece>>;

type PieceName = keyof typeof PIECES;

const HANGER =
  '<path d="M300 116C300 100 322 98 322 82C322 60 284 60 284 82M300 116L186 178M300 116L414 178" fill="none" stroke="#8a7a6c" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>';

/** A piece in `color`, with its shadow; the coordinates of its sheet. */
function drawn(name: PieceName, color: string): string {
  const piece: Piece = PIECES[name];
  const extra = (piece.extra ?? '').replaceAll('"C"', `"${color}"`);
  return (
    (piece.shape === ''
      ? ''
      : `<path d="${piece.shape}" fill="#3a2a24" fill-opacity=".14" transform="translate(16 18)"/>`) +
    (piece.hanger ? HANGER : '') +
    extra +
    `<path d="${piece.shape}" fill="${color}"/>` +
    `<path d="${piece.lines}" fill="none" stroke="#24161a" stroke-opacity=".28" stroke-width="3" stroke-linecap="round"/>`
  );
}

/** The wall behind a piece: a tone, a lighter arch, and the floor. */
function wall(width: number, height: number, tone: string, arch: string): string {
  const [x, top] = [width * 0.16, height * 0.12];
  const half = width / 2 - x;
  return (
    `<rect width="${String(width)}" height="${String(height)}" fill="${tone}"/>` +
    `<path d="M${String(x)} ${String(height)}V${String(top + half)}A${String(half)} ${String(half)} 0 0 1 ${String(width - x)} ${String(top + half)}V${String(height)}Z" fill="${arch}"/>`
  );
}

const TONES = {
  blush: ['#ead9d2', '#f4e8e3'],
  sand: ['#e4dbcd', '#f0e9de'],
  sage: ['#d5dacb', '#e4e8dc'],
  mist: ['#d8dee2', '#e8ecef'],
  clay: ['#d9c0b2', '#e8d5ca'],
} as const;
type Tone = keyof typeof TONES;

let pictures = 0;

/** A piece on its own, whole, or near enough to see its cloth. */
function portrait(
  name: PieceName,
  color: string,
  tone: Tone,
  alt: string,
  near = false,
): StorefrontImage {
  pictures += 1;
  const [base, arch] = TONES[tone];
  const placed = near
    ? `<g transform="translate(-210 -160) scale(2.2)">${drawn(name, color)}</g>`
    : `<g transform="translate(-15 0) scale(1.55)">${drawn(name, color)}</g>`;
  return sampleImage(
    idOf('med', 'f', pictures),
    {
      width: 900,
      height: 1200,
      base,
      content: (near ? wall(900, 1200, arch, base) : wall(900, 1200, base, arch)) + placed,
    },
    alt,
  );
}

type Hung = readonly [piece: PieceName, color: string];

/** Pieces side by side on a rail, as wide as `width`. */
function rail(
  pieces: readonly Hung[],
  { width, height, tone, scale }: { width: number; height: number; tone: Tone; scale: number },
  alt: string,
): StorefrontImage {
  pictures += 1;
  const [base, arch] = TONES[tone];
  const step = width / pieces.length;
  const top = height * 0.14;
  const hung = pieces
    .map(([piece, color], index) => {
      const x = step * (index + 0.5) - 300 * scale;
      return `<g transform="translate(${x.toFixed(0)} ${(top - 64 * scale).toFixed(0)}) scale(${String(scale)})">${drawn(piece, color)}</g>`;
    })
    .join('');
  return sampleImage(
    idOf('med', 'f', pictures),
    {
      width,
      height,
      base,
      content:
        `<rect width="${String(width)}" height="${String(height)}" fill="${base}"/>` +
        `<circle cx="${String(width * 0.72)}" cy="${String(height * 0.52)}" r="${String(height * 0.4)}" fill="${arch}"/>` +
        `<path d="M0 ${String(top)}H${String(width)}" stroke="#8a7a6c" stroke-width="8"/>` +
        hung,
    },
    alt,
  );
}

const COLORS = {
  rosewood: { name: { en: 'Rosewood', fa: 'زرشکی' }, hex: '#8c4450' },
  ink: { name: { en: 'Black', fa: 'مشکی' }, hex: '#2b272c' },
  champagne: { name: { en: 'Champagne', fa: 'شامپاینی' }, hex: '#d9bf9c' },
  camel: { name: { en: 'Camel', fa: 'شتری' }, hex: '#b58457' },
  sage: { name: { en: 'Sage', fa: 'سبز' }, hex: '#7f8d6f' },
  ivory: { name: { en: 'Ivory', fa: 'عاجی' }, hex: '#f5eee2' },
  oat: { name: { en: 'Oat', fa: 'کرم' }, hex: '#d8c8b0' },
  gold: { name: { en: 'Gold', fa: 'طلایی' }, hex: '#c79a4b' },
} as const;
type Color = keyof typeof COLORS;

interface Design {
  readonly handle: string;
  readonly title: Words;
  readonly piece: PieceName;
  readonly tone: Tone;
  /** More than one makes them an option. */
  readonly colors: readonly [Color, ...Color[]];
  readonly sizes: readonly string[];
  readonly price: number;
  readonly former?: number;
  /** Sizes nobody can buy now; every size of a piece that is sold out. */
  readonly gone?: readonly string[];
  readonly rating?: { readonly average: number; readonly count: number };
  readonly type: Words;
  readonly about: Words;
}

const SIZES = ['XS', 'S', 'M', 'L', 'XL'] as const;

const DESIGNS: readonly Design[] = [
  {
    handle: 'silk-slip-dress',
    title: { en: 'Silk slip dress', fa: 'پیراهن ساتن ابریشمی' },
    piece: 'dress',
    tone: 'blush',
    colors: ['rosewood', 'ink', 'champagne'],
    sizes: SIZES,
    price: 18_900,
    former: 23_900,
    gone: ['XL'],
    rating: { average: 4.8, count: 3 },
    type: { en: 'Dresses', fa: 'پیراهن' },
    about: {
      en: 'Cut on the bias so that it falls close and moves with you. The straps can be shortened.',
      fa: 'روی اریب پارچه بریده شده تا نرم بایستد و با شما حرکت کند. بلندی بندها تنظیم می‌شود.',
    },
  },
  {
    handle: 'wool-wrap-coat',
    title: { en: 'Wool wrap coat', fa: 'پالتوی پشمی کمربنددار' },
    piece: 'coat',
    tone: 'sand',
    colors: ['camel', 'ink'],
    sizes: ['S', 'M', 'L'],
    price: 34_900,
    type: { en: 'Coats', fa: 'پالتو' },
    about: {
      en: 'Double-faced wool without a lining, tied with a belt of the same cloth.',
      fa: 'پشم دورو و بدون آستر، با کمربندی از همان پارچه.',
    },
  },
  {
    handle: 'bow-blouse',
    title: { en: 'Bow blouse in crêpe', fa: 'شومیز کرپ پاپیون‌دار' },
    piece: 'blouse',
    tone: 'clay',
    colors: ['ivory'],
    sizes: ['S', 'M', 'L', 'XL'],
    price: 11_500,
    gone: ['S'],
    type: { en: 'Tops', fa: 'شومیز' },
    about: {
      en: 'Full sleeves and a bow that can be worn open.',
      fa: 'آستین پفی و پاپیونی که می‌توان باز گذاشت.',
    },
  },
  {
    handle: 'wide-leg-trousers',
    title: { en: 'Wide-leg trousers', fa: 'شلوار دمپای گشاد' },
    piece: 'trousers',
    tone: 'mist',
    colors: ['ink', 'oat'],
    sizes: ['S', 'M', 'L'],
    price: 13_900,
    type: { en: 'Trousers', fa: 'شلوار' },
    about: {
      en: 'A high waist, a sharp crease and a long, straight fall.',
      fa: 'فاق بلند، خط اتوی تیز و ریزشی بلند و صاف.',
    },
  },
  {
    handle: 'pleated-midi-skirt',
    title: { en: 'Pleated midi skirt', fa: 'دامن میدی پلیسه' },
    piece: 'skirt',
    tone: 'sage',
    colors: ['sage'],
    sizes: ['S', 'M', 'L'],
    price: 12_900,
    former: 15_900,
    type: { en: 'Skirts', fa: 'دامن' },
    about: {
      en: 'Pleats that keep their shape after every wash.',
      fa: 'پلیسه‌هایی که پس از هر شستشو می‌مانند.',
    },
  },
  {
    handle: 'chunky-merino-knit',
    title: { en: 'Chunky merino knit', fa: 'بافت مرینوس درشت' },
    piece: 'knit',
    tone: 'blush',
    colors: ['oat'],
    sizes: ['S', 'M', 'L'],
    price: 15_900,
    gone: ['S', 'M', 'L'],
    type: { en: 'Knitwear', fa: 'بافت' },
    about: {
      en: 'Soft enough to wear on bare skin.',
      fa: 'آن‌قدر نرم که بی‌واسطه روی پوست بنشیند.',
    },
  },
  {
    handle: 'soft-leather-tote',
    title: { en: 'Soft leather tote', fa: 'کیف دستی چرم نرم' },
    piece: 'bag',
    tone: 'sand',
    colors: ['camel'],
    sizes: [],
    price: 26_500,
    type: { en: 'Accessories', fa: 'اکسسوری' },
    about: { en: 'Holds a laptop, and a long day.', fa: 'جا برای لپ‌تاپ و یک روز بلند.' },
  },
  {
    handle: 'gold-hoop-earrings',
    title: { en: 'Gold hoop earrings', fa: 'گوشواره حلقه‌ای طلایی' },
    piece: 'hoops',
    tone: 'clay',
    colors: ['gold'],
    sizes: [],
    price: 6_900,
    type: { en: 'Accessories', fa: 'اکسسوری' },
    about: { en: 'Light enough to forget.', fa: 'آن‌قدر سبک که فراموشش می‌کنید.' },
  },
];

const OPTION_NAMES = {
  color: { en: 'Color', fa: 'رنگ' },
  size: { en: 'Size', fa: 'سایز' },
} as const satisfies Readonly<Record<string, Words>>;

/** What a shopper reads of the cloth: the merchant's own fields of a product. */
const FIELDS: readonly { readonly key: string; readonly name: Words; readonly value: Words }[] = [
  {
    key: 'fabric',
    name: { en: 'Fabric', fa: 'جنس' },
    value: { en: '100% mulberry silk', fa: '۱۰۰٪ ابریشم توت' },
  },
  {
    key: 'fit',
    name: { en: 'Fit', fa: 'فرم' },
    value: { en: 'Close at the bust, loose from the waist', fa: 'جذب در بالاتنه، آزاد از کمر' },
  },
  {
    key: 'model',
    name: { en: 'On the model', fa: 'روی مدل' },
    value: { en: 'She is 176 cm tall and wears S', fa: 'قد مدل ۱۷۶ سانتی‌متر و سایز S' },
  },
  {
    key: 'care',
    name: { en: 'Care', fa: 'نگهداری' },
    value: {
      en: 'Wash by hand in cold water, dry in the shade',
      fa: 'با آب سرد و دست بشویید و در سایه خشک کنید',
    },
  },
];

function productOf(design: Design, index: number, language: Language): StorefrontProduct {
  const title = design.title[language];
  const colorName = (color: Color) => COLORS[color].name[language];
  const views = design.colors.flatMap(
    (color) =>
      [
        [
          color,
          portrait(design.piece, COLORS[color].hex, design.tone, `${title}, ${colorName(color)}`),
        ],
        [
          null,
          portrait(
            design.piece,
            COLORS[color].hex,
            design.tone,
            `${title}, ${colorName(color)}`,
            true,
          ),
        ],
      ] as const,
  );
  const imageOf = (color: Color) => views.find(([of]) => of === color)?.[1].id ?? null;
  const hasColors = design.colors.length > 1;
  const sizes = design.sizes.length === 0 ? [null] : design.sizes;
  const compareAtPrice = design.former === undefined ? null : usd(design.former);
  const variants = design.colors.flatMap((color, row) =>
    sizes.map((size, column) => ({
      id: idOf('var', String.fromCharCode(97 + index), row * 10 + column),
      title: [...(hasColors ? [colorName(color)] : []), ...(size === null ? [] : [size])].join(
        ' / ',
      ),
      sku: null,
      options: [...(hasColors ? [colorName(color)] : []), ...(size === null ? [] : [size])],
      price: usd(design.price),
      compareAtPrice,
      available: size === null || design.gone?.includes(size) !== true,
      imageId: imageOf(color),
      metafields: [],
    })),
  );
  const images = views.map(([, image]) => image);
  return {
    id: idOf('prod', 'f', index),
    handle: design.handle,
    title,
    vendor: null,
    featuredImage: images[0] ?? null,
    price: usd(design.price),
    compareAtPrice,
    priceVaries: false,
    available: variants.some(({ available }) => available),
    rating: design.rating ?? null,
    secondImage: images[1] ?? null,
    descriptionHtml: html(`<p>${design.about[language]}</p>`),
    productType: design.type[language],
    tags: [],
    images,
    options: [
      ...(hasColors
        ? [{ name: OPTION_NAMES.color[language], values: design.colors.map(colorName) }]
        : []),
      ...(design.sizes.length === 0
        ? []
        : [{ name: OPTION_NAMES.size[language], values: [...design.sizes] }]),
    ],
    variants,
    seo: SEO,
    templateSuffix: null,
    publishedAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
    metafields: FIELDS.map(({ key, name, value }) => ({
      key,
      name: name[language],
      type: 'text' as const,
      value: value[language],
      image: null,
    })),
  };
}

const COLLECTIONS: readonly (readonly [string, Words, PieceName, Color, Tone])[] = [
  ['new-in', { en: 'New in', fa: 'تازه‌ها' }, 'dress', 'rosewood', 'blush'],
  ['coats', { en: 'Coats', fa: 'پالتو و کت' }, 'coat', 'camel', 'sand'],
  ['tops', { en: 'Tops', fa: 'شومیز و بلوز' }, 'blouse', 'ivory', 'clay'],
  ['trousers', { en: 'Trousers', fa: 'شلوار' }, 'trousers', 'ink', 'mist'],
  ['knitwear', { en: 'Knitwear', fa: 'بافت' }, 'knit', 'oat', 'sage'],
  ['accessories', { en: 'Accessories', fa: 'اکسسوری' }, 'bag', 'camel', 'sand'],
];

const REVIEWS: readonly (readonly [number, Words, Words, Words])[] = [
  [
    5,
    { en: 'It moves beautifully', fa: 'خیلی زیبا می‌ایستد' },
    {
      en: 'I wore it to my sister’s wedding and then to work with a jumper over it.',
      fa: 'اول در عروسی خواهرم پوشیدم و بعد با یک بافت، سر کار.',
    },
    { en: 'Mina', fa: 'مینا' },
  ],
  [
    5,
    { en: 'True to size', fa: 'سایزبندی درست' },
    {
      en: 'The size guide suggested M, and M fits.',
      fa: 'راهنمای سایز M را پیشنهاد داد و M اندازه بود.',
    },
    { en: 'Clara', fa: 'سارا' },
  ],
  [4, { en: '', fa: '' }, { en: 'Lovely color.', fa: 'رنگ قشنگی دارد.' }, { en: 'Ana', fa: 'آنا' }],
];

function build(language: Language): SampleStore {
  pictures = 0;
  const say = (words: Words) => words[language];
  const collections = COLLECTIONS.map(
    ([handle, title, piece, color, tone], index): StorefrontCollection => ({
      id: idOf('col', 'f', index),
      handle,
      title: say(title),
      descriptionHtml: html(
        `<p>${say({
          en: 'A few good pieces that go with each other, and with what you have.',
          fa: 'چند تکه خوب که با هم، و با لباس‌های شما، جور می‌شوند.',
        })}</p>`,
      ),
      image: portrait(piece, COLORS[color].hex, tone, say(title)),
      metafields: [],
      seo: SEO,
      templateSuffix: null,
      updatedAt: UPDATED_AT,
    }),
  );
  const products = DESIGNS.map((design, index) => productOf(design, index, language));
  const railAlt = say({ en: 'Clothes on a rail', fa: 'لباس‌ها روی رگال' });
  const wide = [
    rail(
      [
        ['coat', COLORS.camel.hex],
        ['dress', COLORS.rosewood.hex],
        ['blouse', COLORS.ivory.hex],
        ['trousers', COLORS.ink.hex],
        ['knit', COLORS.oat.hex],
      ],
      { width: 1800, height: 1000, tone: 'blush', scale: 1.2 },
      railAlt,
    ),
    rail(
      [
        ['dress', COLORS.champagne.hex],
        ['coat', COLORS.ink.hex],
        ['skirt', COLORS.sage.hex],
      ],
      { width: 1200, height: 1500, tone: 'sand', scale: 1.45 },
      railAlt,
    ),
    rail(
      [
        ['knit', COLORS.oat.hex],
        ['skirt', COLORS.sage.hex],
      ],
      { width: 1200, height: 1500, tone: 'sage', scale: 1.6 },
      railAlt,
    ),
  ];
  const look = rail(
    [
      ['blouse', COLORS.ivory.hex],
      ['skirt', COLORS.sage.hex],
    ],
    { width: 1200, height: 1500, tone: 'sand', scale: 1.7 },
    railAlt,
  );
  // As wide as a screen, the pieces to the end of the page, where no words stand.
  const season = rail(
    [
      ['blouse', COLORS.ivory.hex],
      ['skirt', COLORS.sage.hex],
      ['coat', COLORS.camel.hex],
      ['dress', COLORS.rosewood.hex],
      ['trousers', COLORS.ink.hex],
    ],
    { width: 2400, height: 1350, tone: 'blush', scale: 1.55 },
    railAlt,
  );
  const near = [
    portrait('knit', COLORS.oat.hex, 'sage', railAlt, true),
    portrait('coat', COLORS.camel.hex, 'sand', railAlt, true),
    portrait('skirt', COLORS.sage.hex, 'blush', railAlt, true),
  ];
  const menuItem = (handle: string) => {
    const collection = collections.find((item) => item.handle === handle);
    return { title: collection?.title ?? '', href: `/collections/${handle}`, items: [] };
  };
  const aboutTitle = say({ en: 'Our story', fa: 'داستان ما' });
  const about = { title: aboutTitle, href: '/pages/about', items: [] };
  const menus: readonly StorefrontMenu[] = [
    {
      id: idOf('menu', 'f', 1),
      handle: 'main-menu',
      title: say({ en: 'Main menu', fa: 'فهرست اصلی' }),
      items: [
        menuItem('new-in'),
        {
          title: say({ en: 'Clothing', fa: 'پوشاک' }),
          href: '/collections/coats',
          items: ['coats', 'tops', 'trousers', 'knitwear'].map(menuItem),
        },
        menuItem('accessories'),
        about,
      ],
    },
    {
      id: idOf('menu', 'f', 2),
      handle: 'footer',
      title: say({ en: 'Footer', fa: 'پایین صفحه' }),
      items: [
        { title: say({ en: 'Search', fa: 'جستجو' }), href: '/search', items: [] },
        about,
        {
          title: say({ en: 'Refund policy', fa: 'شرایط بازگشت کالا' }),
          href: '/policies/refund',
          items: [],
        },
      ],
    },
  ];
  const blog = {
    id: idOf('blog', 'f', 1),
    handle: 'journal',
    title: say({ en: 'Journal', fa: 'مجله' }),
    seo: SEO,
    templateSuffix: null,
    updatedAt: UPDATED_AT,
  };
  const titles: readonly Words[] = [
    { en: 'One dress, three evenings', fa: 'یک پیراهن، سه شب' },
    { en: 'How to wash wool', fa: 'پشم را چطور بشوییم' },
    { en: 'A wardrobe of ten pieces', fa: 'کمدی با ده تکه لباس' },
  ];
  const articles = titles.map((title, index): StorefrontArticle => ({
    id: idOf('art', 'f', index),
    handle: ['one-dress', 'washing-wool', 'ten-pieces'][index] ?? '',
    blog: { id: blog.id, handle: blog.handle, title: blog.title },
    title: say(title),
    excerpt: say({
      en: 'Small changes that make a good piece last, and look new.',
      fa: 'تغییرهای کوچکی که لباس خوب را ماندگار و تازه نگه می‌دارند.',
    }),
    authorName: say({ en: 'Rosa', fa: 'رزا' }),
    tags: [],
    image: near[index] ?? null,
    publishedAt: `2026-11-${String(28 - index)}T09:00:00.000Z`,
    bodyHtml: html(
      `<p>${say({ en: 'Begin with what you wear most.', fa: 'از لباسی شروع کنید که بیشتر می‌پوشید.' })}</p>`,
    ),
    seo: SEO,
    templateSuffix: null,
    updatedAt: UPDATED_AT,
  }));
  return Object.freeze({
    name: say({ en: 'Rosalind', fa: 'رزالین' }),
    products,
    collections,
    menus,
    pages: [
      {
        id: idOf('page', 'f', 1),
        handle: 'about',
        title: aboutTitle,
        bodyHtml: html(
          `<p>${say({
            en: 'We make clothes for women who have somewhere to be.',
            fa: 'برای زنانی لباس می‌دوزیم که جایی برای رفتن دارند.',
          })}</p>`,
        ),
        seo: SEO,
        templateSuffix: null,
        updatedAt: UPDATED_AT,
      },
    ],
    blog,
    articles,
    reviews: REVIEWS.map(([rating, title, body, author], index): StorefrontReview => ({
      rating,
      title: say(title),
      body: say(body),
      authorName: say(author),
      createdAt: `2026-11-${String(28 - index * 6)}T18:00:00.000Z`,
    })),
    images: [season, look, ...wide, ...near],
    words: say({ en: 'silk', fa: 'ساتن' }),
    fill: {
      images: wide.slice(1),
      // A slide's wide picture, then its tall one.
      blockImages: [season, ...near.slice(1)],
      headings: [
        say({ en: 'Dressed for the new season', fa: 'آماده برای فصل تازه' }),
        say({ en: 'Pieces that belong together', fa: 'لباس‌هایی که به هم می‌آیند' }),
        say({ en: 'Made slowly, worn often', fa: 'با حوصله دوخته، بارها پوشیده' }),
      ],
      labels: [
        say({ en: 'Shop the season', fa: 'خرید مجموعه' }),
        say({ en: 'Our story', fa: 'داستان ما' }),
      ],
      lines: [
        say({ en: 'Free shipping on orders over $150', fa: 'ارسال رایگان برای خریدهای بالا' }),
        say({ en: 'New season', fa: 'فصل تازه' }),
      ],
      richText: [
        `<p>${say({
          en: 'Soft tailoring, silk and good wool, in colors that go with each other.',
          fa: 'دوخت نرم، ابریشم و پشم خوب، در رنگ‌هایی که به هم می‌آیند.',
        })}</p>`,
      ],
      named: {
        logo: null,
        'category-mosaic.heading': null,
        'product-rail.heading': [say({ en: 'New this week', fa: 'تازه‌های این هفته' })],
        'product-recommendations.heading': null,
        'product-reviews.heading': null,
        'shop-the-look.image': [{ mediaId: look.id }],
        'shop-the-look.heading': [say({ en: 'The Sunday look', fa: 'استایل آخر هفته' })],
        'shop-the-look.text': [
          `<p>${say({
            en: 'A blouse with a bow and a skirt that moves. Press a number to choose your size.',
            fa: 'شومیزی با پاپیون و دامنی که با شما حرکت می‌کند. برای انتخاب سایز روی شماره‌ها بزنید.',
          })}</p>`,
        ],
        'look-piece.product': ['bow-blouse', 'pleated-midi-skirt'].flatMap(
          (handle) => products.find((product) => product.handle === handle)?.id ?? [],
        ),
        'newsletter.heading': [say({ en: 'Letters from Rosalind', fa: 'نامه‌های رزالین' })],
        'newsletter.text': [
          `<p>${say({
            en: 'New pieces and how to wear them, once a month.',
            fa: 'لباس‌های تازه و شیوهٔ پوشیدنشان، ماهی یک بار.',
          })}</p>`,
        ],
        'facts.heading': null,
        'text.heading': [say({ en: 'Delivery and returns', fa: 'ارسال و بازگشت' })],
        'text.body': [
          `<p>${say({
            en: 'Sent within two working days. Try it on at home: you have thirty days to send it back.',
            fa: 'ارسال تا دو روز کاری. در خانه پرو کنید؛ سی روز برای بازگرداندن آن فرصت دارید.',
          })}</p>`,
        ],
        kicker: [
          say({ en: 'Autumn and winter', fa: 'پاییز و زمستان' }),
          say({ en: 'Worn together', fa: 'کنار هم' }),
          say({ en: 'From our workroom', fa: 'از کارگاه ما' }),
        ],
        promise: [
          say({ en: 'Sent within two days', fa: 'ارسال تا دو روز' }),
          say({ en: 'Thirty days to return', fa: 'سی روز مهلت بازگشت' }),
          say({ en: 'Help with your size', fa: 'راهنمایی برای سایز' }),
        ],
        detail: [
          say({
            en: 'Wrapped by hand, tracked to your door.',
            fa: 'با بسته‌بندی دستی و کد رهگیری.',
          }),
          say({
            en: 'Try it on at home and take your time.',
            fa: 'در خانه پرو کنید و عجله نکنید.',
          }),
          say({ en: 'Write to us, a person answers.', fa: 'برای ما بنویسید؛ یک نفر پاسخ می‌دهد.' }),
        ],
        perks: [
          say({
            en: 'Sent within two days\nThirty days to return\nGift wrapping on request',
            fa: 'ارسال تا دو روز\nسی روز مهلت بازگشت\nبسته‌بندی هدیه',
          }),
        ],
        sizeChart: [
          say({
            en: 'Size | Bust | Waist | Hips\nXS | 80-83 | 62-65 | 88-91\nS | 84-87 | 66-69 | 92-95\nM | 88-92 | 70-74 | 96-100\nL | 93-98 | 75-80 | 101-106\nXL | 99-105 | 81-88 | 107-113',
            fa: 'سایز | دور سینه | دور کمر | دور باسن\nXS | 80-83 | 62-65 | 88-91\nS | 84-87 | 66-69 | 92-95\nM | 88-92 | 70-74 | 96-100\nL | 93-98 | 75-80 | 101-106\nXL | 99-105 | 81-88 | 107-113',
          }),
        ],
        sizeHelp: [
          `<p>${say({
            en: 'Hold the tape level and close, not tight. Between two sizes, take the larger one.',
            fa: 'متر را صاف و نزدیک بدن نگه دارید، نه سفت. اگر بین دو سایز هستید، بزرگ‌تر را بردارید.',
          })}</p>`,
        ],
      },
      products: products.slice(0, 4).map(({ id }) => id),
    },
  });
}

const built = new Map<Language, SampleStore>();

/** The boutique in the language of `locale`, English for one it does not speak. */
export function fashionSample(locale: string): SampleStore {
  const language: Language = new Intl.Locale(locale).language === 'fa' ? 'fa' : 'en';
  const store = built.get(language) ?? build(language);
  built.set(language, store);
  return store;
}
