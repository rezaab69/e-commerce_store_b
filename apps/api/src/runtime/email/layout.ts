// The base layout of every email the platform sends (P1.1.6): one column, a title, paragraphs,
// an optional code, an optional button, sections such as the lines of an order, and a footer, in
// HTML and plain text, under the name or logo of a store and in its color (P4.10.1). All text is
// escaped here, so callers pass plain strings, never markup. The direction follows the locale, and
// alignment is logical (`start`), so right-to-left languages need nothing else (engineering
// standards §7.3).
import { textDirection } from '@sb/i18n';

/** Whose email it is: a store's. */
interface EmailBrand {
  readonly name: string;
  readonly url: string;
  readonly logo: { readonly url: string; readonly width: number; readonly height: number } | null;
  /** Of the button, as `#rrggbb`. */
  readonly color: string;
  readonly textColor: string;
}

export type EmailSection =
  | {
      readonly kind: 'items';
      readonly title: string;
      readonly items: readonly {
        readonly title: string;
        /** Lines under the title. */
        readonly details: readonly string[];
        readonly amount: string;
      }[];
    }
  | {
      readonly kind: 'totals';
      readonly rows: readonly {
        readonly label: string;
        readonly amount: string;
        readonly strong?: boolean;
      }[];
    }
  | { readonly kind: 'lines'; readonly title: string; readonly lines: readonly string[] };

export interface EmailContent {
  readonly locale: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
  /** A one-time code, shown large between the paragraphs and the button. */
  readonly code?: string | undefined;
  readonly action?: { readonly label: string; readonly url: string } | undefined;
  /** Shown under the button, with the address, for clients that block buttons. */
  readonly linkHint: string;
  readonly sections?: readonly EmailSection[] | undefined;
  readonly footer: string;
  /** Of the store's business, in lines under the footer; empty for none. */
  readonly signature?: string | undefined;
  /** How to get no more of these: in every marketing email. */
  readonly unsubscribe?: { readonly label: string; readonly url: string } | undefined;
  /** Without one the email is the platform's own, and carries no name above the title. */
  readonly brand?: EmailBrand | undefined;
}

export interface RenderedEmail {
  readonly html: string;
  readonly text: string;
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escape(text: string): string {
  return text.replaceAll(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const STYLE = {
  paragraph: `margin:0 0 16px;${FONT};font-size:16px;line-height:24px;color:#1f2933`,
  title: `margin:0 0 24px;${FONT};font-size:22px;line-height:30px;color:#1f2933`,
  button:
    'display:inline-block;padding:12px 20px;border-radius:6px;background:#1f4ed8;' +
    `color:#ffffff;${FONT};font-size:16px;font-weight:600;text-decoration:none`,
  code:
    `margin:24px 0;${FONT};font-size:32px;line-height:40px;font-weight:700;letter-spacing:6px;` +
    'color:#1f2933',
  hint: `margin:0 0 16px;${FONT};font-size:13px;line-height:20px;color:#52606d`,
  brand: `margin:0 0 24px;${FONT};font-size:18px;line-height:26px;font-weight:700`,
  heading: `margin:24px 0 8px;${FONT};font-size:16px;line-height:24px;color:#1f2933`,
  cell: `padding:8px 0;border-top:1px solid #e4e7eb;${FONT};font-size:14px;line-height:20px;color:#1f2933`,
  detail: 'color:#52606d',
  footer: `margin:32px 0 0;${FONT};font-size:12px;line-height:18px;color:#7b8794`,
};

/** Digits read left to right in every language. */
function codeHtml({ code }: EmailContent): string {
  return code === undefined ? '' : `<p dir="ltr" style="${STYLE.code}">${escape(code)}</p>\n`;
}

function actionHtml(content: EmailContent): string {
  if (content.action === undefined) return '';
  const url = escape(content.action.url);
  const { brand } = content;
  const colors =
    brand === undefined
      ? ''
      : `;background:${escape(brand.color)};color:${escape(brand.textColor)}`;
  return [
    `<p style="margin:24px 0"><a href="${url}" style="${STYLE.button}${colors}">`,
    `${escape(content.action.label)}</a></p>`,
    `<p style="${STYLE.hint}">${escape(content.linkHint)}<br>`,
    `<span style="word-break:break-all">${url}</span></p>`,
  ].join('');
}

function unsubscribeHtml({ unsubscribe }: EmailContent): string {
  if (unsubscribe === undefined) return '';
  return `<br><a href="${escape(unsubscribe.url)}" style="color:#52606d">${escape(unsubscribe.label)}</a>`;
}

function brandHtml({ brand }: EmailContent): string {
  if (brand === undefined) return '';
  const { name, url, logo } = brand;
  const shown =
    logo === null
      ? escape(name)
      : `<img src="${escape(logo.url)}" alt="${escape(name)}" width="${String(logo.width)}" height="${String(logo.height)}" style="display:block;border:0;max-width:100%">`;
  return `<p style="${STYLE.brand}"><a href="${escape(url)}" style="color:#1f2933;text-decoration:none">${shown}</a></p>\n`;
}

function signatureHtml({ signature = '' }: EmailContent): string {
  if (signature === '') return '';
  const lines = signature.split('\n').map(escape).join('<br>');
  return `\n<p style="${STYLE.footer}">${lines}</p>`;
}

/** Names and addresses may be in another direction than the email: each is laid out by its own. */
const isolated = (text: string): string => `<bdi>${escape(text)}</bdi>`;

function rowHtml(start: string, end: string): string {
  return (
    `<tr><td style="${STYLE.cell};text-align:start;vertical-align:top">${start}</td>` +
    `<td style="${STYLE.cell};text-align:end;vertical-align:top;white-space:nowrap">${end}</td></tr>`
  );
}

function tableHtml(rows: readonly string[]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">\n${rows.join('\n')}\n</table>`;
}

function headingHtml(title: string): string {
  return `<h2 style="${STYLE.heading}">${escape(title)}</h2>\n`;
}

function sectionHtml(section: EmailSection): string {
  switch (section.kind) {
    case 'items':
      return `${headingHtml(section.title)}${tableHtml(
        section.items.map(({ title, details, amount }) =>
          rowHtml(
            [
              isolated(title),
              ...details.map(
                (detail) => `<br><span style="${STYLE.detail}">${isolated(detail)}</span>`,
              ),
            ].join(''),
            isolated(amount),
          ),
        ),
      )}`;
    case 'totals':
      return tableHtml(
        section.rows.map(({ label, amount, strong = false }) =>
          strong
            ? rowHtml(`<strong>${escape(label)}</strong>`, `<strong>${isolated(amount)}</strong>`)
            : rowHtml(escape(label), isolated(amount)),
        ),
      );
    case 'lines':
      return `${headingHtml(section.title)}<p style="${STYLE.paragraph}">${section.lines
        .map(isolated)
        .join('<br>')}</p>`;
  }
}

function sectionText(section: EmailSection): string[] {
  switch (section.kind) {
    case 'items':
      return [
        section.title,
        ...section.items.flatMap(({ title, details, amount }) => [
          `- ${title}: ${amount}`,
          ...details.map((detail) => `  ${detail}`),
        ]),
        '',
      ];
    case 'totals':
      return [...section.rows.map(({ label, amount }) => `${label}: ${amount}`), ''];
    case 'lines':
      return [section.title, ...section.lines, ''];
  }
}

export function renderEmailLayout(content: EmailContent): RenderedEmail {
  const dir = textDirection(content.locale);
  const { sections = [] } = content;
  const paragraphs = content.paragraphs
    .map((paragraph) => `<p style="${STYLE.paragraph}">${escape(paragraph)}</p>`)
    .join('\n');
  const html = `<!doctype html>
<html lang="${escape(content.locale)}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(content.title)}</title>
</head>
<body style="margin:0;padding:0;background:#f5f7fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7fa">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px">
<tr><td dir="${dir}" style="padding:32px;text-align:start">
${brandHtml(content)}<h1 style="${STYLE.title}">${escape(content.title)}</h1>
${paragraphs}
${codeHtml(content)}${actionHtml(content)}${sections.map((section) => `\n${sectionHtml(section)}`).join('')}
<p style="${STYLE.footer}">${escape(content.footer)}${unsubscribeHtml(content)}</p>${signatureHtml(content)}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
  const lines = content.paragraphs.flatMap((paragraph) => [paragraph, '']);
  if (content.code !== undefined) lines.push(content.code, '');
  if (content.action !== undefined) {
    lines.push(`${content.action.label}: ${content.action.url}`, '');
  }
  lines.push(...sections.flatMap(sectionText), '--');
  if (content.brand !== undefined) lines.push(`${content.brand.name}: ${content.brand.url}`);
  lines.push(content.footer);
  if (content.unsubscribe !== undefined) {
    lines.push(`${content.unsubscribe.label}: ${content.unsubscribe.url}`);
  }
  if (content.signature !== undefined && content.signature !== '') {
    lines.push('', content.signature);
  }
  lines.push('');
  return { html, text: lines.join('\n') };
}
