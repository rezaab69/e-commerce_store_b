/**
 * Liveness, for the load balancer: answers while the process can answer at all, and checks no
 * dependency, like the API's `/healthz` (API design §10.4). The proxy does not run for it.
 */
export function GET(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
}
