// Where a live page is rendered from, and with which status (NFR-COMP-02): its own route, or the
// route of the theme's 404 template with status 404 when no route serves the path or shoppers
// cannot see the resource it names. The proxy decides this before rendering, because Next.js
// keeps a status set on a rewrite but renders a page that throws `notFound()` as an error shell.
import type { NamedResource } from '@sb/theme-sdk/runtime';
import type { LivePage } from './routing.ts';

export interface LivePageAnswer {
  readonly rewrite: string;
  readonly status: 200 | 404;
}

/**
 * `visible` looks a resource up as shoppers see it. When it cannot tell, it says `true`: the page
 * then looks the resource up again and answers 404 itself, as before P3-WP10.
 */
export async function resolveLivePage(
  rewrite: string,
  page: LivePage,
  visible: (resource: NamedResource) => Promise<boolean>,
): Promise<LivePageAnswer> {
  switch (page.kind) {
    case 'served':
      return { rewrite, status: 200 };
    case 'missing':
      return { rewrite: page.rewrite, status: 404 };
    case 'resource':
      return (await visible(page.resource))
        ? { rewrite, status: 200 }
        : { rewrite: page.missing, status: 404 };
  }
}
