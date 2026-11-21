// Whether this storefront instance reaches the API: it asks the API's readiness, which checks the
// database. For deploy smoke tests and diagnosis, and the path of one trace from the storefront
// through the API to the database (infrastructure §8). The load balancer uses /healthz, never this
// route: an API outage must not take storefront instances out of service, since cached pages keep
// working (system architecture §15). The proxy does not run for it.
import { serializeError } from '@sb/telemetry';

import { checkApi, createStorefrontApi } from '../../../api.ts';
import { env } from '../../../env.ts';

const api = createStorefrontApi(env.API_URL);

export async function GET(): Promise<Response> {
  const check = await checkApi(api);
  if (!check.ready) {
    process.stderr.write(
      `${JSON.stringify({
        level: 'warn',
        service: 'storefront',
        event: 'api.check_failed',
        reason: check.reason,
        err: serializeError(check.error),
      })}\n`,
    );
  }
  return Response.json(
    check.ready ? { status: 'ok' } : { status: 'unavailable', reason: check.reason },
    {
      status: check.ready ? 200 : 503,
      headers: { 'cache-control': 'no-store' },
    },
  );
}
