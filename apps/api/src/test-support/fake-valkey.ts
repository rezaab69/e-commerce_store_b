// A Valkey client for the HTTP application's unit tests: it connects to nothing. Without `eval`
// every rate-limit bucket falls back to the process's own; its duplicate, the cache invalidation
// subscriber, never receives a message.
interface FakeValkey {
  readonly status: 'ready';
  connect(): Promise<void>;
  quit(): Promise<void>;
  disconnect(): void;
  on(): FakeValkey;
  subscribe(): Promise<number>;
  publish(): Promise<number>;
  duplicate(): FakeValkey;
}

export function fakeValkey(): FakeValkey {
  const client: FakeValkey = {
    status: 'ready',
    connect: () => Promise.resolve(),
    quit: () => Promise.resolve(),
    disconnect: () => undefined,
    on: () => client,
    subscribe: () => Promise.resolve(1),
    publish: () => Promise.resolve(0),
    duplicate: () => fakeValkey(),
  };
  return client;
}
