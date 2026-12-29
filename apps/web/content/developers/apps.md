# Apps

An app is a program that a store installs. It gets its own access to the store, hears of events, and can show a page of its own inside the admin. Use an [API token](authentication) for a script of your own; make an app when somebody else should be able to let your program in, and to take it out again.

There are two kinds:

- A **custom app** is made for one store, by the organization that owns it. The store needs a plan with API access.
- A **partner app** is made for many stores, by an organization with a partner profile. Until it is listed, it can be installed only in stores of your own organization, development stores among them.

## Register an app

An owner or administrator of the organization registers it in the admin under **Settings → Apps → Develop apps**, with:

- the permissions it asks for, which are also the most it is ever given;
- one or more redirect addresses, which must use `https`, or `http` on `localhost` while you build it;
- optionally the address of its page in the admin;
- optionally an address for events, and the topics it wants.

You then see a client ID, which starts with `app_`, and a client secret, which starts with `sbs_`. The secret is shown this once. Keep it on your server: whoever has it can act as your app.

## Install it: OAuth 2.0 with PKCE

Apps are let in with the authorization code flow of OAuth 2.0, with PKCE. Any OAuth library works with these addresses:

- Authorization: `{ADMIN_URL}/apps/authorize`
- Tokens: `{API_URL}/oauth/v1/token`
- Revocation: `{API_URL}/oauth/v1/revoke`

1. Send the browser to the authorization address with `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge` and `code_challenge_method=S256`. Add `scope`, with permissions separated by spaces, to ask for fewer than you registered.
2. A person who may manage apps chooses the store, sees what you ask for, and agrees. Nobody can give an app more than they may do themselves.
3. The browser comes back to your `redirect_uri` with `code` and your `state`. Check that the `state` is the one you gave this browser. If they refused, there is an `error=access_denied` instead of a code.
4. Trade the code at the token address within 60 seconds, with your client secret and the `code_verifier`. It works once. The app is installed at this moment.

The answer has an `access_token`, a `refresh_token`, the `scope` you were given, and the `store_id` for the paths of the Admin API.

An access token works for an hour, in that store only. Send it as `Authorization: Bearer sba_…`. When it ends, send `grant_type=refresh_token` with the refresh token. Keep these in mind:

- **Every answer has a new refresh token.** Store it before you use the new access token. The one before still works for two minutes, in case the answer was lost.
- **Using an older refresh token ends every token of the installation**, because it looks stolen. So let one process refresh at a time.
- A refresh token ends 90 days after its last use.

If the token address answers `invalid_grant`, somebody has to install the app again.

## Hear of events

Events arrive as described in [Webhooks](webhooks), with these differences:

- You register one address for all stores. `SB-Store-Id` says which store an event is from.
- They are signed with your client secret. After you changed it, there is a second signature with the old secret for as long as you chose.
- Topics that need a permission the store did not give are not sent.
- `app.uninstalled` always comes, as the last event of a store. Its tokens have stopped by then. Delete what you keep of the store.
- We do not switch off the address of an app that only fails. Each event is still tried for 48 hours only.

## Show a page in the admin

The admin shows your page in a frame, to people who hold every permission your app has in the store. Cookies of your site are usually not sent in a frame, so do not rely on them. Ask the admin for a **session token** instead: a JWT that says who is there.

The page and the admin talk with `postMessage`. Every message has `sb: 1` and a `type`. First send `ready`; the admin answers with `init`, which has `storeId`, `locale` and `direction`. Then you can send:

- `session-token` with an `id` of your choice. The answer has the same `id`, `token` and `expiresAt`, or its type is `refused`.
- `title` with a `title` for the page.
- `toast` with `tone` (`success` or `error`) and a `text`, for a short message.
- `navigate` with a `path` in the store's admin, such as `/products`.

Always check `event.source` and `event.origin` before you believe a message, as the example does.

On your server, check the signature of the session token (`HS256` with your client secret) and these claims: `aud` is your client ID, and `exp` is in the future. `dest` is the store and `sub` the person. A token works for a minute, so ask for a new one with each request.

Allow the admin to frame the page, and nobody else: send `Content-Security-Policy: frame-ancestors {ADMIN_URL}`.

## Add to a store's pages

An app can add three kinds of things to the pages of a store. Each is a page of yours, at an `https` address, which we show in a frame:

- a **block**, which merchants place in their theme, as the section **App block** or inside the product page;
- a **window** (`embed`) in a corner of every page, such as a chat;
- a **pixel**, which nobody sees and which hears what happens on the pages.

Declare them with the app, under **Develop apps** or as `extensions` in the API, at most ten:

```json
{
  "extensions": [
    {
      "kind": "block",
      "handle": "size-guide",
      "name": "Size guide",
      "url": "https://app.example.com/size-guide",
      "consent": "none"
    },
    {
      "kind": "pixel",
      "handle": "ads",
      "name": "Ad results",
      "url": "https://app.example.com/pixel",
      "consent": "marketing"
    }
  ]
}
```

`consent` says what a visitor must have allowed first: `analytics` for counting, `marketing` for advertising. A pixel always needs one of them, a window may, and a block has `none`. Until then we do not call your server.

Installing the app shows nothing yet. Merchants place blocks themselves, and switch windows and pixels on under **Settings → Apps**. A store keeps the extensions it agreed to: ask for authorization again after you add one or change an address. Keep the `handle`, because themes refer to it.

We add to your address where it is shown: `store_id`, `locale`, `page` (such as `product`, `collection` or `index`) and `resource_id`, the product or collection of the page, when it has one. We never say who is looking.

The frame has no origin of its own. Scripts, forms and new tabs work. Cookies, storage and the page around it are out of reach. Your server must allow the frame, so send no `X-Frame-Options`. Requests from your page to your server have the origin `null`.

The page and the frame talk with `postMessage`:

| Message | From | Holds |
| --- | --- | --- |
| `sb-app-height` | A block | `height` in pixels. Until you send it the block has no height |
| `sb-app-look` | The page, to a block | `color` and `background` of the page around it |
| `sb-app-size` | A window | `width` and `height`. It starts at 64 by 64 and may have 400 by 640 |
| `sb-app-page` | The page, to a window | `page` and `resourceId`, when the visitor moves on |
| `sb-app-event` | The page, to a pixel | `event`: a view, an addition to the cart, the start of a checkout or a purchase |

A block that fits its text and takes the colors of the page:

```html
<script>
  const tell = () =>
    parent.postMessage(
      { type: 'sb-app-height', height: document.documentElement.offsetHeight },
      '*',
    );
  addEventListener('message', ({ source, data }) => {
    if (source !== parent || data.type !== 'sb-app-look') return;
    document.body.style.color = data.color;
    document.body.style.background = data.background;
    tell();
  });
  new ResizeObserver(tell).observe(document.documentElement);
</script>
```

Nothing of an app is shown on the checkout, on account pages or on an order's page. Purchases still reach pixels.

## A complete app

This app for Node.js needs no other packages. It can be installed, shows how many products the store has, and forgets the store when it is uninstalled. Start it with `CLIENT_ID`, `CLIENT_SECRET` and `PORT`, and with its own address in `APP_URL`; register `APP_URL` plus `/callback`, `/events` and `/page` as its addresses.

```js
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const { APP_URL, CLIENT_ID, CLIENT_SECRET, PORT } = process.env;
const ADMIN = process.env.ADMIN_URL ?? '{ADMIN_URL}';
const API = process.env.API_URL ?? '{API_URL}';

// Keep both in a database, the tokens encrypted.
const started = new Map(); // state → code verifier
const stores = new Map(); // store → its tokens

const hmac = (...parts) =>
  parts.reduce((all, part) => all.update(part), createHmac('sha256', CLIENT_SECRET)).digest();
const same = (given, expected) =>
  given.length === expected.length && timingSafeEqual(given, expected);

async function fetchTokens(fields) {
  const answer = await fetch(`${API}/oauth/v1/token`, {
    method: 'POST',
    body: new URLSearchParams({ ...fields, client_id: CLIENT_ID, client_secret: CLIENT_SECRET }),
  });
  const tokens = await answer.json();
  if (!answer.ok) throw new Error(tokens.error);
  stores.set(tokens.store_id, {
    access: tokens.access_token,
    refresh: tokens.refresh_token,
    until: Date.now() + (tokens.expires_in - 60) * 1000,
  });
  return tokens.store_id;
}

async function callApi(storeId, path) {
  if (stores.get(storeId).until < Date.now()) {
    const { refresh } = stores.get(storeId);
    await fetchTokens({ grant_type: 'refresh_token', refresh_token: refresh });
  }
  return fetch(`${API}/admin/v1/stores/${storeId}${path}`, {
    headers: { authorization: `Bearer ${stores.get(storeId).access}` },
  });
}

// The store of a genuine session token, or null.
function storeOf(token) {
  const [header, claims, signature = ''] = String(token).split('.');
  if (!same(Buffer.from(signature, 'base64url'), hmac(`${header}.${claims}`))) return null;
  const { aud, dest, exp } = JSON.parse(Buffer.from(claims, 'base64url'));
  return aud === CLIENT_ID && exp > Date.now() / 1000 ? dest : null;
}

// The receiver of the guide “Webhooks”, with the client secret.
function isGenuine(header, body) {
  const parts = String(header).split(',').map((part) => part.split('='));
  const time = parts.find(([name]) => name === 't')?.[1];
  if (!(Math.abs(Date.now() / 1000 - Number(time)) <= 300)) return false;
  const expected = hmac(`${time}.`, body);
  return parts.some(([name, value]) => name === 'v1' && same(Buffer.from(value, 'hex'), expected));
}

const PAGE = `<!doctype html><title>Product counter</title><p id="count">…</p><script type="module">
  const admin = ${JSON.stringify(ADMIN)};
  const send = (message) => window.parent.postMessage({ sb: 1, ...message }, admin);
  window.addEventListener('message', async ({ data, origin, source }) => {
    if (origin !== admin || source !== window.parent || data.sb !== 1) return;
    if (data.type === 'init') send({ type: 'session-token', id: '1' });
    if (data.type !== 'session-token') return;
    const headers = { authorization: 'Bearer ' + data.token };
    const { count } = await (await fetch('/count', { headers })).json();
    document.querySelector('#count').textContent = 'Products: ' + count;
  });
  send({ type: 'ready' });
</script>`;

const routes = {
  'GET /install': (request, response) => {
    const state = randomBytes(16).toString('hex');
    const verifier = randomBytes(32).toString('base64url');
    started.set(state, verifier);
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: `${APP_URL}/callback`,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    response.writeHead(302, {
      location: `${ADMIN}/apps/authorize?${query}`,
      'set-cookie': `state=${state}; HttpOnly; SameSite=Lax; Path=/`,
    });
    response.end();
  },
  'GET /callback': async (request, response, { query }) => {
    const state = query.get('state');
    const verifier = started.get(state);
    started.delete(state);
    // Only the browser that began may finish: nobody is led into a store of somebody else.
    if (!verifier || !String(request.headers.cookie).includes(`state=${state}`)) {
      response.writeHead(400).end('Start again.');
      return;
    }
    if (query.has('error')) {
      response.end('Not installed.');
      return;
    }
    const storeId = await fetchTokens({
      grant_type: 'authorization_code',
      code: query.get('code'),
      redirect_uri: `${APP_URL}/callback`,
      code_verifier: verifier,
    });
    response.end(`Installed in ${storeId}.`);
  },
  'POST /events': (request, response, { body }) => {
    if (!isGenuine(request.headers['sb-signature'], body)) {
      response.writeHead(401).end();
      return;
    }
    response.writeHead(200).end();
    const event = JSON.parse(body);
    console.log(event.type, event.id);
    if (event.type === 'app.uninstalled') stores.delete(event.storeId);
  },
  'GET /page': (request, response) => {
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `frame-ancestors ${ADMIN}`,
    });
    response.end(PAGE);
  },
  'GET /count': async (request, response) => {
    const storeId = storeOf(request.headers.authorization?.replace('Bearer ', ''));
    if (!stores.has(storeId)) {
      response.writeHead(401).end();
      return;
    }
    const products = await (await callApi(storeId, '/products?limit=100')).json();
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ count: products.data.length }));
  },
};

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const url = new URL(request.url, APP_URL);
  const route = routes[`${request.method} ${url.pathname}`];
  try {
    if (!route) response.writeHead(404).end();
    else await route(request, response, { query: url.searchParams, body: Buffer.concat(chunks) });
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(Number(PORT));
```

## Development stores

A partner can create up to ten development stores, under **Settings → Apps → Develop apps**. They are free for as long as you like and do not count towards your plan. They take test payments only and cannot be opened to shoppers.

## List your app

A listed app is shown to every merchant under **Apps** in the admin, and every store can install it. Send it from **Settings → Apps → Develop apps** with **Send for review**, or with `POST /admin/v1/organizations/{orgId}/apps/{appId}/listing`:

- a line that says what it does for a merchant, and a description in plain text: what it does, what it costs, and why it needs each permission;
- a category, a support address and your privacy policy;
- the **install address**, where **Install** leads. We add the store as `store_id`. Your program starts the authorization there, as `/install` of the app above does. It may ask people to sign up first.

A person reads this, with the name, the permissions, the events and the extensions of the app as they are at that moment. The answer comes by email to the contact address of your partner profile, and says what to change if something is missing.

What was reviewed is what merchants give:

- To change the text or the permissions, send the app again. The listing before stays until the new one is accepted.
- You can register more permissions at any time and try them in your own stores. Stores of others are offered only those that were reviewed. An authorization that asks for another in `scope` is refused, so ask for a new permission once it is accepted.
- The name cannot change while the app is listed or waits for its review. Take it out of the marketplace first.

**Take back** ends new installations. Stores that have the app keep it.
