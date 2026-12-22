// The base layout of every email the platform sends (P1.1.6): one column, a title, paragraphs,
// an optional code, an optional button and a footer, in HTML and plain text. All text is escaped here, so callers
// pass plain strings, never markup. The direction follows the locale, and alignment is logical
// (`start`), so right-to-left languages need nothing else (engineering standards §7.3).
import { textDirection } from '@sb/i18n';

export interface EmailContent {
  readonly locale: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
  /** A one-time code, shown large between the paragraphs and the button. */
  readonly code?: string | undefined;
  readonly action?: { readonly label: string; readonly url: string } | undefined;
  /** Shown under the button, with the address, for clients that block buttons. */
  readonly linkHint: string;
  readonly footer: string;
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
  footer: `margin:32px 0 0;${FONT};font-size:12px;line-height:18px;color:#7b8794`,
};

/** Digits read left to right in every language. */
function codeHtml({ code }: EmailContent): string {
  return code === undefined ? '' : `<p dir="ltr" style="${STYLE.code}">${escape(code)}</p>\n`;
}

function actionHtml(content: EmailContent): string {
  if (content.action === undefined) return '';
  const url = escape(content.action.url);
  return [
    `<p style="margin:24px 0"><a href="${url}" style="${STYLE.button}">`,
    `${escape(content.action.label)}</a></p>`,
    `<p style="${STYLE.hint}">${escape(content.linkHint)}<br>`,
    `<span style="word-break:break-all">${url}</span></p>`,
  ].join('');
}

export function renderEmailLayout(content: EmailContent): RenderedEmail {
  const dir = textDirection(content.locale);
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
<h1 style="${STYLE.title}">${escape(content.title)}</h1>
${paragraphs}
${codeHtml(content)}${actionHtml(content)}
<p style="${STYLE.footer}">${escape(content.footer)}</p>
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
  lines.push('--', content.footer, '');
  return { html, text: lines.join('\n') };
}
