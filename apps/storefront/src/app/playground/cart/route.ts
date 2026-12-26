// The sample cart of the theme playground (storefront §16; P4.2.4), where a store answers
// `/cart/data`: the header's count, the drawer and the cart's page show it. It is empty when the
// page that asks renders without data. The demos of themes show it too (P5.8.4).
import { sampleCart } from '../../../playground/sample-cart.ts';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Response {
  const empty = (request.headers.get('referer') ?? '').includes('data=empty');
  return Response.json(sampleCart(empty), { headers: { 'cache-control': 'no-store' } });
}
