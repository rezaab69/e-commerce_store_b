// Lists come a page at a time, each with the cursor of the next (API reference, “Lists”).
import type { CallOptions } from './client.ts';

interface Page<Item> {
  readonly data: readonly Item[];
  readonly page: { readonly nextCursor: string | null };
}

/**
 * Every item of a list, page after page, as they are asked for:
 *
 * ```ts
 * for await (const order of paginate(admin.listOrders, { query: { limit: 100 } })) { … }
 * ```
 */
export async function* paginate<Request extends { readonly query?: object }, Item>(
  list: (request: Request, options?: CallOptions) => Promise<Page<Item>>,
  request: NoInfer<Request>,
  options?: CallOptions,
): AsyncGenerator<Item, void, undefined> {
  let cursor: string | null = null;
  do {
    const query: object = { ...request.query, ...(cursor === null ? {} : { cursor }) };
    const { data, page }: Page<Item> = await list({ ...request, query }, options);
    yield* data;
    cursor = page.nextCursor;
  } while (cursor !== null);
}
