// The address of a page shown with another template than its own (THM-010; storefront §11): the draft
// pages read it from this parameter, which live pages do not know.

/** The SDK's `TEMPLATE_PARAMETER`, whose entry point for the server would load with it here. */
const TEMPLATE_PARAMETER = 'previewTemplate';

/** The types of template that have alternates: what can be given one. */
const ALTERNATE_TYPES = ['product', 'collection', 'page', 'blog', 'article'] as const;

export type AlternateType = (typeof ALTERNATE_TYPES)[number];

/** The type of a template with alternates, or `null` for another. */
export function alternateTypeOf(template: string): AlternateType | null {
  const [type] = template.split('.');
  return ALTERNATE_TYPES.find((candidate) => candidate === type) ?? null;
}

/** `path` shown with `template`; with a usual template, as shoppers see it. */
export function pathWithTemplate(path: string, template: string): string {
  const url = new URL(path, 'https://store.invalid');
  url.searchParams.delete(TEMPLATE_PARAMETER);
  if (template.includes('.')) url.searchParams.set(TEMPLATE_PARAMETER, template);
  return `${url.pathname}${url.search}`;
}
