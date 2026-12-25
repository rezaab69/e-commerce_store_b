// A stand-in for Zarinpal's sandbox and Zibal's test account, for the end-to-end tests of the
// checkout (P4-WP7, P6-WP9): their APIs as the module's stubs answer them, and the page shoppers
// pay on, with a bank that approves, asks for another step, declines, or says nothing. Run by
// `pnpm --filter @sb/api test-bank`; the API uses it with `ZARINPAL_SANDBOX_URL` and `ZIBAL_TEST_URL`. It listens on this machine alone and knows no real payment.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { ZarinpalStub } from '../src/modules/payments/test-support/zarinpal-stub.ts';
import { ZibalStub } from '../src/modules/payments/test-support/zibal-stub.ts';

const PORT = 4010;
const stub = new ZarinpalStub();
const zibal = new ZibalStub();

const PAGE_PATH = /^\/pg\/StartPay\/([AS][0-9A-Za-z]{35})(?:\/(pay|verify|decline))?$/;
const ZIBAL_API = new Set(['/request/lazy', '/verify', '/v1/inquiry']);
const ZIBAL_PAGE_PATH = /^\/start\/(\d+)(?:\/(pay|decline))?$/;

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function page(response: ServerResponse, title: string, links: readonly [string, string][]): void {
  const list = links.map(([href, text]) => `<p><a href="${href}">${text}</a></p>`).join('');
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(
    `<!doctype html><html lang="en"><title>${title}</title><h1>${title}</h1>${list}</html>`,
  );
}

/** Zibal's page: nobody pays on it who does not come from the merchant's site. */
function zibalPage(request: IncomingMessage, response: ServerResponse, pathname: string): boolean {
  const [, trackId = '', action] = ZIBAL_PAGE_PATH.exec(pathname) ?? [];
  const payment = zibal.payments.get(trackId);
  if (payment === undefined) return false;
  if (action === undefined) {
    if (request.headers.referer === undefined) {
      page(response, 'Zibal test: no Referer', []);
      return true;
    }
    page(response, `Zibal test: ${String(payment.amount)} rials`, [
      [`/start/${trackId}/pay`, 'Pay'],
      [`/start/${trackId}/decline`, 'Decline'],
    ]);
    return true;
  }
  zibal.pay(trackId, action === 'pay' ? 'approved' : 'declined');
  const back = new URL(payment.callbackUrl);
  back.searchParams.set('success', action === 'pay' ? '1' : '0');
  back.searchParams.set('status', String(payment.status));
  back.searchParams.set('trackId', trackId);
  back.searchParams.set('orderId', payment.orderId);
  response.writeHead(302, { location: back.toString() }).end();
  return true;
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { pathname } = new URL(request.url ?? '/', 'http://bank.test');
  if (pathname === '/healthz') {
    response.writeHead(200).end();
    return;
  }
  if (request.method === 'POST' && pathname.startsWith('/pg/v4/payment/')) {
    const reply = await stub.fetch(`http://bank.test${pathname}`, { body: await bodyOf(request) });
    response.writeHead(reply.status, { 'content-type': 'application/json' });
    response.end(await reply.text());
    return;
  }
  if (request.method === 'POST' && ZIBAL_API.has(pathname)) {
    const reply = await zibal.fetch(`http://bank.test${pathname}`, { body: await bodyOf(request) });
    response.writeHead(reply.status, { 'content-type': 'application/json' });
    response.end(await reply.text());
    return;
  }
  if (zibalPage(request, response, pathname)) return;
  const [, authority = '', action] = PAGE_PATH.exec(pathname) ?? [];
  const payment = stub.payments.get(authority);
  if (payment === undefined) {
    response.writeHead(404).end();
    return;
  }
  const here = `/pg/StartPay/${authority}`;
  if (action === undefined) {
    page(response, `Test bank: ${String(payment.amount)} rials`, [
      [`${here}/pay`, 'Pay'],
      [`${here}/verify`, 'Pay with a one-time password'],
      [`${here}/decline`, 'Decline'],
    ]);
    return;
  }
  if (action === 'verify') {
    page(response, 'Enter your one-time password', [
      [`${here}/pay`, 'Confirm'],
      [`${here}/decline`, 'Give up'],
    ]);
    return;
  }
  stub.pay(authority, action === 'pay' ? 'approved' : 'declined');
  const back = new URL(payment.callbackUrl);
  back.searchParams.set('Authority', authority);
  back.searchParams.set('Status', action === 'pay' ? 'OK' : 'NOK');
  response.writeHead(302, { location: back.toString() }).end();
}

createServer((request, response) => {
  answer(request, response).catch((error: unknown) => {
    process.stderr.write(`test-bank: ${String(error)}\n`);
    response.writeHead(500).end();
  });
}).listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`The test bank listens on http://127.0.0.1:${String(PORT)}\n`);
});
