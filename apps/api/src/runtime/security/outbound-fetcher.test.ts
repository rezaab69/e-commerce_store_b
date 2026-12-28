import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { BLOCKED_ADDRESSES, BLOCKED_URLS, PUBLIC_ADDRESSES } from './outbound-corpus.ts';
import {
  isPublicAddress,
  OutboundFetcher,
  OutboundRefused,
  type OutboundRefusal,
} from './outbound-fetcher.ts';

async function refusalOf(attempt: Promise<unknown>): Promise<OutboundRefusal | 'none'> {
  try {
    await attempt;
    return 'none';
  } catch (error) {
    if (error instanceof OutboundRefused) return error.reason;
    throw error;
  }
}

describe('the addresses outbound requests may reach (security §6.5)', () => {
  it.for(BLOCKED_ADDRESSES)('refuses %s: %s', ([address]) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.for(PUBLIC_ADDRESSES)('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it('refuses what is not an address', () => {
    expect(isPublicAddress('images.example')).toBe(false);
    expect(isPublicAddress('')).toBe(false);
  });
});

describe('URLs refused before any lookup', () => {
  const resolve = vi.fn(() => Promise.resolve(['93.184.215.14']));
  const fetcher = new OutboundFetcher({ resolve });

  it.for(BLOCKED_URLS)('refuses %s (%s)', async ([url]) => {
    expect(await refusalOf(fetcher.fetch(url, { maxBytes: 1024, allowHttp: true }))).not.toBe(
      'none',
    );
  });

  it('looks nothing up for them', () => {
    expect(resolve).not.toHaveBeenCalled();
  });

  it('names why', async () => {
    const reasons = await Promise.all(
      [
        'ftp://images.example/a.png',
        'https://images.example:8443/a.png',
        'https://user:secret@images.example/a.png',
        'https://2130706433/a.png',
        'not a url',
      ].map((url) => refusalOf(fetcher.fetch(url, { maxBytes: 1024 }))),
    );
    expect(reasons).toEqual(['scheme', 'port', 'credentials', 'address', 'invalid_url']);
  });

  it('takes http only when asked to', async () => {
    expect(await refusalOf(fetcher.fetch('http://images.example/a.png', { maxBytes: 1 }))).toBe(
      'scheme',
    );
  });
});

describe('names that resolve to a refused address', () => {
  it('refuses a name with any refused address among its answers', async () => {
    for (const answers of [['10.0.0.1'], ['93.184.215.14', '169.254.169.254'], ['::1']]) {
      const fetcher = new OutboundFetcher({ resolve: () => Promise.resolve(answers) });
      expect(
        await refusalOf(fetcher.fetch('https://images.example/a.png', { maxBytes: 1024 })),
        answers.join(),
      ).toBe('address');
    }
  });

  it('refuses a name that resolves to nothing', async () => {
    const fetcher = new OutboundFetcher({ resolve: () => Promise.resolve([]) });
    expect(await refusalOf(fetcher.fetch('https://images.example/a.png', { maxBytes: 1 }))).toBe(
      'unresolved',
    );
  });
});

describe('fetching (against a local server, with a test policy)', () => {
  let server: Server;
  let port = 0;
  const hits: string[] = [];
  const LOCAL = '127.0.0.1';
  let posted: unknown;

  function respond(request: IncomingMessage, response: ServerResponse): void {
    const path = request.url ?? '/';
    hits.push(path);
    const at = (target: string) => `http://${target}:${String(port)}`;
    switch (path) {
      case '/image':
        response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from([1, 2, 3, 4]));
        return;
      case '/to-image':
        response.writeHead(302, { location: '/image' }).end();
        return;
      case '/to-private-name':
        response.writeHead(302, { location: `${at('private.test')}/image` }).end();
        return;
      case '/to-metadata':
        response.writeHead(301, { location: `${at('169.254.169.254')}/latest/meta-data/` }).end();
        return;
      case '/to-other-port':
        response.writeHead(302, { location: 'http://public.test:8080/image' }).end();
        return;
      case '/loop':
        response.writeHead(302, { location: '/loop' }).end();
        return;
      case '/large':
        response.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(2048));
        return;
      case '/large-chunked':
        response.writeHead(200, { 'content-type': 'image/png' });
        response.write(Buffer.alloc(600));
        response.end(Buffer.alloc(600));
        return;
      case '/echo': {
        const parts: Buffer[] = [];
        request.on('data', (part: Buffer) => parts.push(part));
        request.on('end', () => {
          posted = {
            body: Buffer.concat(parts).toString('utf8'),
            length: request.headers['content-length'],
            mine: request.headers['x-mine'],
          };
          response.writeHead(204).end();
        });
        return;
      }
      case '/missing':
        response.writeHead(404).end();
        return;
      case '/slow':
        // Never answers; the fetcher's time limit ends it.
        return;
      default:
        response.writeHead(500).end();
    }
  }

  beforeAll(async () => {
    server = createServer(respond);
    await new Promise<void>((resolve) => server.listen(0, LOCAL, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  /** `public.test` is the local server, treated as public; `private.test` is a private address. */
  function fetcher(resolve = vi.fn(namesOf)): OutboundFetcher {
    return new OutboundFetcher({
      resolve,
      isAllowedAddress: (address) => address === LOCAL || isPublicAddress(address),
      ports: { http: port, https: 443 },
      maxRedirects: 3,
    });
  }

  function namesOf(hostname: string): Promise<readonly string[]> {
    return Promise.resolve(hostname === 'public.test' ? [LOCAL] : ['10.0.0.7']);
  }

  const url = (path: string) => `http://public.test:${String(port)}${path}`;

  it('reads the body and its type', async () => {
    const response = await fetcher().fetch(url('/image'), { allowHttp: true, maxBytes: 1024 });
    expect(response).toMatchObject({ status: 200, contentType: 'image/png', url: url('/image') });
    expect([...response.bytes]).toEqual([1, 2, 3, 4]);
  });

  it('follows a redirect, checking where it goes', async () => {
    const response = await fetcher().fetch(url('/to-image'), { allowHttp: true, maxBytes: 64 });
    expect(response.url).toBe(url('/image'));
  });

  it('refuses a redirect into a private address, by name or literal, without connecting', async () => {
    hits.length = 0;
    expect(
      await refusalOf(fetcher().fetch(url('/to-private-name'), { allowHttp: true, maxBytes: 64 })),
    ).toBe('address');
    expect(
      await refusalOf(fetcher().fetch(url('/to-metadata'), { allowHttp: true, maxBytes: 64 })),
    ).toBe('address');
    expect(hits).toEqual(['/to-private-name', '/to-metadata']);
  });

  it('refuses a redirect to another port', async () => {
    expect(
      await refusalOf(fetcher().fetch(url('/to-other-port'), { allowHttp: true, maxBytes: 64 })),
    ).toBe('port');
  });

  it('stops after the redirect limit', async () => {
    expect(await refusalOf(fetcher().fetch(url('/loop'), { allowHttp: true, maxBytes: 64 }))).toBe(
      'redirects',
    );
  });

  it('connects to the address it checked, even when the name later resolves elsewhere', async () => {
    let answers = 0;
    const rebinding = vi.fn(() => {
      answers += 1;
      return Promise.resolve(answers === 1 ? [LOCAL] : ['10.0.0.7']);
    });
    const response = await fetcher(rebinding).fetch(url('/image'), {
      allowHttp: true,
      maxBytes: 64,
    });
    expect(response.status).toBe(200);
    expect(rebinding).toHaveBeenCalledTimes(1);
  });

  it('refuses a body over the limit, declared or streamed', async () => {
    expect(
      await refusalOf(fetcher().fetch(url('/large'), { allowHttp: true, maxBytes: 1024 })),
    ).toBe('too_large');
    expect(
      await refusalOf(fetcher().fetch(url('/large-chunked'), { allowHttp: true, maxBytes: 1000 })),
    ).toBe('too_large');
  });

  it('refuses an answer other than success', async () => {
    expect(
      await refusalOf(fetcher().fetch(url('/missing'), { allowHttp: true, maxBytes: 64 })),
    ).toBe('status');
  });

  it('gives up after its time limit', async () => {
    expect(
      await refusalOf(
        fetcher().fetch(url('/slow'), { allowHttp: true, maxBytes: 64, timeoutMs: 200 }),
      ),
    ).toBe('timeout');
  });

  describe('posting (P8-WP2)', () => {
    const post = (path: string, plainPosts = true, resolve = namesOf) =>
      new OutboundFetcher({
        resolve,
        isAllowedAddress: (address) => address === LOCAL || isPublicAddress(address),
        ports: { http: port, https: 443 },
        plainPosts,
      }).post(url(path), { body: '{"é":1}', headers: { 'x-mine': 'yes' }, timeoutMs: 300 });

    it('sends the body and answers the status, whatever it is', async () => {
      expect(await post('/echo')).toBe(204);
      expect(posted).toEqual({ body: '{"é":1}', length: '8', mine: 'yes' });
      expect(await post('/missing')).toBe(404);
    });

    it('follows no redirect', async () => {
      hits.length = 0;
      expect(await post('/to-image')).toBe(302);
      expect(hits).toEqual(['/to-image']);
    });

    it('takes https alone, and no name with a private address', async () => {
      expect(await refusalOf(post('/echo', false))).toBe('scheme');
      expect(await refusalOf(post('/echo', true, () => Promise.resolve(['10.0.0.7'])))).toBe(
        'address',
      );
    });

    it('gives up when neither the server nor the name server answers in time', async () => {
      expect(await refusalOf(post('/slow'))).toBe('timeout');
      expect(await refusalOf(post('/echo', true, () => new Promise(() => undefined)))).toBe(
        'timeout',
      );
    });
  });
});
