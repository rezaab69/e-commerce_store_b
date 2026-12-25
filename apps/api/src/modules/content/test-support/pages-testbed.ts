// In-memory adapters for the use cases of pages, blogs, articles and redirects (testing strategy §7).
// Constraints, the outbox and row-level security are proven against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import type {
  DocumentRecord,
  DocumentRepository,
  DocumentState,
} from '../application/documents.ts';
import {
  type ArticleState,
  type BlogState,
  type PageState,
  PageUseCases,
} from '../application/pages.ts';
import {
  MovedAddresses,
  type RedirectRecord,
  type RedirectRepository,
  RedirectUseCases,
} from '../application/redirects.ts';
import type { RedirectPair } from '../domain/redirects.ts';

class MemoryDocuments<S extends DocumentState> implements DocumentRepository<S> {
  readonly rows = new Map<Uuid, DocumentRecord<S>>();
  /** What makes two documents share handles, such as the blog of articles. */
  readonly #scope: (state: Partial<S>) => unknown;
  /** Handles another request takes between a use case's check and its write; each once. */
  readonly takenOnWrite = new Set<string>();

  constructor(scope: (state: Partial<S>) => unknown = () => null) {
    this.#scope = scope;
  }

  #isTaken(state: S, except: Uuid | null): boolean {
    if (this.takenOnWrite.delete(state.handle)) return true;
    return [...this.rows.values()].some(
      (row) =>
        row.id !== except && row.handle === state.handle && this.#scope(row) === this.#scope(state),
    );
  }

  find(id: Uuid): Promise<DocumentRecord<S> | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  handlesLike(base: string, state: Omit<S, 'handle'>): Promise<readonly string[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => this.#scope(row) === this.#scope(state as Partial<S>))
        .map(({ handle }) => handle)
        .filter((handle) => handle === base || handle.startsWith(`${base}-`)),
    );
  }

  insert(id: Uuid, state: S, now: Date): Promise<'saved' | 'handle_taken'> {
    if (this.#isTaken(state, null)) return Promise.resolve('handle_taken');
    this.rows.set(id, { ...state, id, version: 1, createdAt: now, updatedAt: now });
    return Promise.resolve('saved');
  }

  replace(
    id: Uuid,
    expectedVersion: number,
    state: S,
    now: Date,
  ): Promise<'saved' | 'version_conflict' | 'handle_taken'> {
    const row = this.rows.get(id);
    if (row?.version !== expectedVersion) return Promise.resolve('version_conflict');
    if (this.#isTaken(state, id)) return Promise.resolve('handle_taken');
    this.rows.set(id, { ...row, ...state, version: expectedVersion + 1, updatedAt: now });
    return Promise.resolve('saved');
  }

  delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    if (this.rows.get(id)?.version !== expectedVersion) return Promise.resolve(false);
    return Promise.resolve(this.rows.delete(id));
  }
}

class MemoryRedirects implements RedirectRepository {
  readonly rows = new Map<string, RedirectRecord>();
  readonly #next: () => Uuid;

  constructor(next: () => Uuid) {
    this.#next = next;
  }

  list({
    limit,
    after,
    search,
  }: Parameters<RedirectRepository['list']>[0]): Promise<readonly RedirectRecord[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(({ from, to }) => search === null || `${from} ${to}`.includes(search))
        .filter(({ from }) => after === null || from > after)
        .toSorted((a, b) => (a.from < b.from ? -1 : 1))
        .slice(0, limit),
    );
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.size);
  }

  find(id: Uuid): Promise<RedirectRecord | null> {
    return Promise.resolve([...this.rows.values()].find((row) => row.id === id) ?? null);
  }

  target(from: string): Promise<string | null> {
    return Promise.resolve(this.rows.get(from)?.to ?? null);
  }

  insert(redirect: RedirectRecord): Promise<boolean> {
    if (this.rows.has(redirect.from)) return Promise.resolve(false);
    this.rows.set(redirect.from, redirect);
    return Promise.resolve(true);
  }

  async delete(id: Uuid): Promise<boolean> {
    const row = await this.find(id);
    return row !== null && this.rows.delete(row.from);
  }

  save(pairs: readonly RedirectPair[], kind: 'auto' | 'manual', now: Date): Promise<number> {
    let known = 0;
    for (const { from, to } of pairs) {
      const row = this.rows.get(from);
      if (row !== undefined) known += 1;
      this.rows.set(from, { id: row?.id ?? this.#next(), from, to, kind, createdAt: now });
    }
    return Promise.resolve(known);
  }

  follow(moves: readonly RedirectPair[]): Promise<void> {
    for (const { from, to } of moves) {
      this.rows.delete(decodeURI(to).toLowerCase());
      const old = encodeURI(from).toLowerCase();
      for (const row of this.rows.values()) {
        if (row.to.toLowerCase() === old) this.rows.set(row.from, { ...row, to });
      }
    }
    return Promise.resolve();
  }
}

interface PagesTestbed {
  readonly clock: ManualClock;
  readonly useCases: PageUseCases;
  readonly redirects: RedirectUseCases;
  readonly storedRedirects: MemoryRedirects;
  readonly pages: MemoryDocuments<PageState>;
  readonly events: string[];
  readonly usable: Set<Uuid>;
}

export function pagesTestbed(): PagesTestbed {
  const clock = manualClock(new Date('2026-12-24T10:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  const events: string[] = [];
  const usable = new Set<Uuid>();
  const pages = new MemoryDocuments<PageState>();
  const blogs = new MemoryDocuments<BlogState>();
  const articles = new MemoryDocuments<ArticleState>(({ blogId }) => blogId);
  const storedRedirects = new MemoryRedirects(() => ids.next());
  const redirectDeps = {
    clock,
    ids,
    redirects: () => storedRedirects,
    events: {
      changed: () => {
        events.push('redirects.changed');
        return Promise.resolve();
      },
    },
  };
  const addresses = new MovedAddresses(redirectDeps);
  const useCases = new PageUseCases({
    clock,
    ids,
    pages: () => Object.assign(pages, { list: () => Promise.resolve([...pages.rows.values()]) }),
    blogs: () =>
      Object.assign(blogs, {
        list: () => Promise.resolve([...blogs.rows.values()]),
        lockCreation: () => Promise.resolve(),
        articlesCounts: () =>
          Promise.resolve(
            new Map(
              [...blogs.rows.keys()].map((id) => [
                id,
                [...articles.rows.values()].filter(({ blogId }) => blogId === id).length,
              ]),
            ),
          ),
      }),
    articles: () =>
      Object.assign(articles, {
        list: ({ blogId }: { readonly blogId: Uuid }) =>
          Promise.resolve([...articles.rows.values()].filter((row) => row.blogId === blogId)),
        publishedHandles: (blogId: Uuid) =>
          Promise.resolve(
            [...articles.rows.values()]
              .filter((row) => row.blogId === blogId && row.publishedAt !== null)
              .map(({ handle }) => handle),
          ),
        mediaUses: (mediaId: Uuid) =>
          Promise.resolve(
            [...articles.rows.values()].filter((row) => row.imageMediaId === mediaId).length,
          ),
        releaseMedia: (mediaId: Uuid) => {
          const released = [...articles.rows.values()].filter(
            (row) => row.imageMediaId === mediaId,
          );
          for (const row of released) articles.rows.set(row.id, { ...row, imageMediaId: null });
          return Promise.resolve(released);
        },
      }),
    richText: { sanitize: (html) => html.replaceAll(/<script.*?<\/script>/g, '') },
    usableImage: (id) => Promise.resolve(usable.has(id)),
    moved: (moves) => addresses.moved(moves),
    events: {
      page: (kind, { handle }) => {
        events.push(`page.${kind} ${handle}`);
        return Promise.resolve();
      },
      blog: ({ handle }) => {
        events.push(`blog ${handle}`);
        return Promise.resolve();
      },
      article: ({ handle }) => {
        events.push(`article ${handle}`);
        return Promise.resolve();
      },
    },
  });
  return {
    clock,
    useCases,
    redirects: new RedirectUseCases(redirectDeps),
    storedRedirects,
    pages,
    events,
    usable,
  };
}
