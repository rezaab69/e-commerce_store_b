// Numbers that only the browser knows, such as how many pieces it keeps, in the digits of the page's
// language. Prices never pass here: the server writes them.
export function shownNumber(value: number): string {
  const { lang } = document.documentElement;
  return new Intl.NumberFormat(lang === '' ? undefined : lang).format(value);
}
