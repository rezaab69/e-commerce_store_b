// What proves that a delivery comes from the platform (API design §11.3): an HMAC-SHA256 of the
// moment and the body with the webhook's secret, both of which a receiver has. The moment is signed
// too, so that nobody can send a delivery again later as if it were new.
import { createHmac } from 'node:crypto';

function signature(secret: string, seconds: number, body: string): string {
  return createHmac('sha256', secret)
    .update(`${String(seconds)}.${body}`)
    .digest('hex');
}

/** `t=1798454400,v1=5257a8…`, with one `v1` for each secret: two for a day after a rotation. */
export function signatureHeader(secrets: readonly string[], at: Date, body: string): string {
  const seconds = Math.floor(at.getTime() / 1_000);
  return [
    `t=${String(seconds)}`,
    ...secrets.map((secret) => `v1=${signature(secret, seconds, body)}`),
  ].join(',');
}
