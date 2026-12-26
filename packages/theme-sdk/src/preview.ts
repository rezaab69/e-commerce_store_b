// The query parameter that carries a preview token (storefront §11): links and forms add it on a
// page in preview, the browser's requests to the store pass it on, and the proxy takes it off.
export const PREVIEW_PARAMETER = 'preview';

/** In a draft, the alternate template to show a page with, such as `page.wide` (THM-010). */
export const TEMPLATE_PARAMETER = 'previewTemplate';
