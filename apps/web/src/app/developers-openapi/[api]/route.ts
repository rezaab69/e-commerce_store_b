// The OpenAPI documents, for tools that make clients of them (P8.1.2).
import { isApiName, referenceOf } from '../../../developers/reference.ts';
import { apiAddressOf, webEnv } from '../../../env.ts';

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly api: string }> },
): Promise<Response> {
  const { api } = await params;
  if (!isApiName(api)) return new Response(null, { status: 404 });
  return Response.json(
    { ...referenceOf(api).document, servers: [{ url: apiAddressOf(webEnv()) }] },
    {
      headers: {
        // Anybody's tool may read it from a page of its own; it holds nothing of anybody.
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=300',
        'content-disposition': `inline; filename="${api}.openapi.json"`,
      },
    },
  );
}
