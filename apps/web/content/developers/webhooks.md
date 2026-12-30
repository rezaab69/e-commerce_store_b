# Webhooks

A webhook tells your program of an event the moment it happens: an order is placed, a product changes, stock falls. You need not ask the API every few minutes.

## Create a webhook

An owner or administrator of the store creates it in the admin under **Settings → Webhooks**: a name, the address of your program, and the topics to hear of. The admin then shows a secret that starts with `whsec_`. It is shown this once. Your program needs it to check that a delivery comes from us.

An [app](apps) has no need of this: it names one address when it is registered and hears of every store that installed it.

The address must be public and use `https` on the standard port, without a user name or password in it. An address in a private network is refused, also when only its name leads there.

## What you receive

Every delivery is a `POST` with a JSON body:

```json
{
  "id": "evt_01jd2m4q7r8s9t0v1w2x3y4z5a",
  "type": "order.placed",
  "version": 1,
  "storeId": "store_01jcz7k2n4p6q8r0s2t4v6w8xy",
  "occurredAt": "2026-12-28T10:24:31.123Z",
  "actor": { "type": "shopper", "id": "cus_01jd2m3n5p7q9r1s3t5v7w9xyz" },
  "data": { "orderId": "ord_01jd2m4p6q8r0s2t4v6w8x0yza" }
}
```

The `data` holds identifiers and little else. Ask the API for the rest, with an API token: you then have the latest state, whatever order the deliveries come in.

These headers come with it:

- `SB-Topic`: the type of the event, such as `order.placed`.
- `SB-Event-Id`: the identifier of the event. It is the same each time the event is sent.
- `SB-Store-Id`: the store.
- `SB-Signature`: the moment of sending and the signature, as `t=1798453471,v1=5257a869…`.

## Check the signature

Anyone can send a request to your address. Trust one only after these steps:

1. Take `t` and every `v1` from `SB-Signature`. For a day after the secret was changed there are two `v1`, one for each secret.
2. Refuse the request if `t` is more than five minutes away from your clock. Someone may be repeating an old delivery.
3. Compute the HMAC-SHA256 of `t`, a full stop and the body, with the whole secret as the key, in hexadecimal. Use the body as it arrived, byte for byte, before you parse it.
4. Accept the request if one of the `v1` is equal to your result. Compare in constant time.
5. Skip an event whose `SB-Event-Id` you have handled already, and still answer `200`.

This is a complete receiver for Node.js, without other packages. Start it with the secret in `WEBHOOK_SECRET` and a port in `PORT`:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const TOLERANCE_SECONDS = 300;
const handled = new Set();

function isGenuine(header, body) {
  const parts = String(header).split(',').map((part) => part.split('='));
  const time = parts.find(([name]) => name === 't')?.[1];
  if (!(Math.abs(Date.now() / 1000 - Number(time)) <= TOLERANCE_SECONDS)) return false;
  const expected = createHmac('sha256', process.env.WEBHOOK_SECRET)
    .update(`${time}.`)
    .update(body)
    .digest();
  return parts
    .filter(([name]) => name === 'v1')
    .map(([, value]) => Buffer.from(value, 'hex'))
    .some((given) => given.length === expected.length && timingSafeEqual(given, expected));
}

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (!isGenuine(request.headers['sb-signature'], body)) {
    response.writeHead(401).end();
    return;
  }
  response.writeHead(200).end();
  const event = JSON.parse(body);
  if (handled.has(event.id)) return;
  handled.add(event.id);
  console.log(event.type, event.id);
}).listen(Number(process.env.PORT));
```

In a real program, keep the identifiers you have handled in your database, not in memory.

## Answer quickly

Answer with any status from 200 to 299 within ten seconds. Put work that takes longer into a queue of your own and answer first. We do not read the body of your answer, and we do not follow redirects.

## When a delivery fails

We send it again after 30 seconds and then after longer and longer waits, for up to 48 hours. This has two consequences:

- **The same event can arrive more than once.** That is what the identifier is for.
- **Events can arrive in another order** than they happened. Compare `occurredAt`, or ask the API for the latest state.

If every delivery fails for seven days, we switch the webhook off and send the store an email. Nothing is kept for it from then on. After you switch it on again, ask the API for what changed meanwhile.

Under **Settings → Webhooks** you see every delivery of the last 30 days, with your program's answer. From there you can send any of them again, or send a test. A test has the type `webhook.test`.

## Change the secret

Choose **New secret** in the admin. For a day we sign with both the new and the old secret, so you can change your program without losing a delivery.

## Topics

Each topic, with the fields of its `data`:

{WEBHOOK_TOPICS}
