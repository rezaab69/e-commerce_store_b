// The cart as one browser tab knows it (P4.2.4): what the store last answered, with the shopper's
// changes that it has not confirmed yet laid over it. Changes are sent one at a time, in order, so
// that two quick ones cannot create two carts or arrive reversed; a change that waits is replaced
// by a later one of the same line. A refused change is taken back, and the store says why.
import {
  CART_PAGE,
  CART_PATHS,
  type CartAddition,
  type CartAnswer,
  type CartNoticeText,
  cartUrl,
  parseCartAnswer,
  type ShownCart,
} from './cart.ts';

export interface CartState {
  /** `loading` until the store first answered; `unavailable` when it did not. */
  readonly status: 'loading' | 'ready' | 'unavailable';
  /**
   * The cart with the shopper's own changes shown at once. Its amounts are always the store's:
   * while `pending`, they are of before the change.
   */
  readonly cart: ShownCart | null;
  /** Whether a change waits for the store's answer. */
  readonly pending: boolean;
  /** Why the last change was refused; `null` once another succeeds. */
  readonly message: string | null;
  /** Whether the last change failed without an answer of the store's. */
  readonly failed: boolean;
  /** What changed since the shopper last saw the cart; kept until they dismiss it. */
  readonly notices: readonly CartNoticeText[];
}

export interface CartOutcome {
  readonly ok: boolean;
  readonly message: string | null;
}

type Operation =
  | { readonly kind: 'read' }
  | { readonly kind: 'add'; readonly input: CartAddition }
  | { readonly kind: 'change'; readonly lineId: string; readonly quantity: number }
  | { readonly kind: 'note'; readonly note: string }
  | { readonly kind: 'discount'; readonly code: string; readonly applied: boolean };

interface Queued {
  readonly operation: Operation;
  readonly settle: ((outcome: CartOutcome) => void)[];
}

/** What the store uses of the page. */
export interface CartEnvironment {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly search: () => string;
  readonly go: (url: string) => void;
  /** Notices outlive a page: the store says each once, perhaps while only the count is shown. */
  readonly storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

export interface CartStore {
  subscribe(listener: () => void): () => void;
  getState(): CartState;
  /** Asks the store for the cart, unless it already is or was asked. */
  load(): void;
  /** Asks again, as after the page came back from the browser's history. */
  refresh(): Promise<CartOutcome>;
  add(input: CartAddition): Promise<CartOutcome>;
  /** `0` removes the line. */
  setQuantity(lineId: string, quantity: number): Promise<CartOutcome>;
  setNote(note: string): Promise<CartOutcome>;
  /**
   * Applies a discount code in the place of the one the cart has. Why it was refused is only in the
   * outcome: it belongs beside the field, not with the cart's other messages.
   */
  applyDiscountCode(code: string): Promise<CartOutcome>;
  removeDiscountCode(code: string): Promise<CartOutcome>;
  dismissNotices(): void;
  /** Shows the cart: the theme's drawer if the page has one, the cart's page otherwise. */
  open(): void;
  /** Registers the page's drawer; the function returned takes it back. */
  onOpen(show: () => void): () => void;
}

export const INITIAL_CART_STATE: CartState = Object.freeze({
  status: 'loading',
  cart: null,
  pending: false,
  message: null,
  failed: false,
  notices: Object.freeze([]),
});

const NOTICES_KEY = 'sb-cart-notices';
const FAILED: CartOutcome = Object.freeze({ ok: false, message: null });

function itemCountOf(cart: ShownCart): number {
  return cart.lines.reduce((count, { quantity }) => count + quantity, 0);
}

/** `cart` as it will be once `operation` is confirmed, but for its amounts. */
function applied(cart: ShownCart, operation: Operation): ShownCart {
  switch (operation.kind) {
    case 'read':
      return cart;
    case 'add':
      return { ...cart, itemCount: cart.itemCount + operation.input.quantity };
    case 'note':
      return { ...cart, note: operation.note };
    case 'discount':
      // Whether a code applies is the store's to say; one that is removed goes at once.
      return operation.applied
        ? cart
        : {
            ...cart,
            discountCodes: cart.discountCodes.filter(({ code }) => code !== operation.code),
          };
    case 'change': {
      const { lineId, quantity } = operation;
      const before = itemCountOf(cart);
      const changed = {
        ...cart,
        lines:
          quantity === 0
            ? cart.lines.filter(({ id }) => id !== lineId)
            : cart.lines.map((line) => (line.id === lineId ? { ...line, quantity } : line)),
      };
      return { ...changed, itemCount: cart.itemCount + itemCountOf(changed) - before };
    }
  }
}

function requestOf(operation: Operation): { path: string; body: unknown } {
  switch (operation.kind) {
    case 'read':
      return { path: CART_PATHS.read, body: undefined };
    case 'add':
      return { path: CART_PATHS.add, body: operation.input };
    case 'change':
      return {
        path: CART_PATHS.change,
        body: { lineId: operation.lineId, quantity: operation.quantity },
      };
    case 'note':
      return { path: CART_PATHS.note, body: { note: operation.note } };
    case 'discount':
      return {
        path: CART_PATHS.discount,
        body: { code: operation.code, applied: operation.applied },
      };
  }
}

/** Whether `later` makes a waiting `earlier` pointless. */
function replaces(later: Operation, earlier: Operation): boolean {
  if (later.kind === 'change') return earlier.kind === 'change' && earlier.lineId === later.lineId;
  return later.kind === earlier.kind && (later.kind === 'read' || later.kind === 'note');
}

export function createCartStore(environment: CartEnvironment): CartStore {
  const listeners = new Set<() => void>();
  const drawers = new Set<() => void>();
  const queue: Queued[] = [];
  let state = INITIAL_CART_STATE;
  let confirmed: ShownCart | null = null;
  let asked = false;
  let running = false;

  function publish(change: Partial<CartState>): void {
    state = {
      ...state,
      ...change,
      cart:
        confirmed === null
          ? null
          : queue.reduce((cart, { operation }) => applied(cart, operation), confirmed),
      pending: queue.some(({ operation }) => operation.kind !== 'read'),
    };
    for (const listener of listeners) listener();
  }

  function keptNotices(): CartNoticeText[] {
    try {
      const kept: unknown = JSON.parse(environment.storage()?.getItem(NOTICES_KEY) ?? '[]');
      return (
        parseCartAnswer({ cart: { ...EMPTY, notices: kept }, message: null })?.cart?.notices ?? []
      ).slice();
    } catch {
      // Storage the browser refuses, or a value that is not ours.
      return [];
    }
  }

  function keepNotices(notices: readonly CartNoticeText[]): void {
    try {
      const storage = environment.storage();
      if (notices.length === 0) storage?.removeItem(NOTICES_KEY);
      else storage?.setItem(NOTICES_KEY, JSON.stringify(notices));
    } catch {
      // Without storage they last as long as the page.
    }
  }

  /** The notices kept and `cart`'s own, of lines it still has; a line's later one wins. */
  function noticesWith(cart: ShownCart): readonly CartNoticeText[] {
    const earlier = state.notices.length > 0 ? state.notices : keptNotices();
    const fresh = new Set(cart.notices.map(({ lineId }) => lineId));
    const lines = new Set(cart.lines.map(({ id }) => id));
    const notices = [
      ...earlier.filter(({ lineId }) => lines.has(lineId) && !fresh.has(lineId)),
      ...cart.notices,
    ];
    keepNotices(notices);
    return notices;
  }

  async function send(operation: Operation): Promise<CartAnswer | null> {
    const { path, body } = requestOf(operation);
    try {
      const response = await environment.fetch(cartUrl(path, environment.search()), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return parseCartAnswer(await response.json());
    } catch {
      return null;
    }
  }

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    for (let next = queue[0]; next !== undefined; next = queue[0]) {
      const answer = await send(next.operation);
      queue.shift();
      const { kind } = next.operation;
      const cart = answer?.cart ?? null;
      if (cart !== null) confirmed = cart;
      const failed = answer === null || (cart === null && answer.message === null);
      publish({
        status: confirmed === null ? 'unavailable' : 'ready',
        ...(kind === 'read'
          ? {}
          : kind === 'discount'
            ? { failed: false, message: null }
            : { failed, message: answer?.message ?? null }),
        ...(cart === null ? {} : { notices: noticesWith(cart) }),
      });
      const outcome = failed ? FAILED : { ok: answer.message === null, message: answer.message };
      for (const settle of next.settle) settle(outcome);
    }
    running = false;
  }

  function enqueue(operation: Operation): Promise<CartOutcome> {
    asked = true;
    return new Promise((resolve) => {
      const settle = [resolve];
      // The first is being sent while running: it cannot be replaced any more.
      const waiting = queue.findIndex(
        (queued, index) => index >= (running ? 1 : 0) && replaces(operation, queued.operation),
      );
      if (waiting === -1) queue.push({ operation, settle });
      else {
        const [replaced] = queue.splice(waiting, 1);
        queue.push({ operation, settle: [...(replaced?.settle ?? []), ...settle] });
      }
      publish({});
      void run();
    });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: () => state,
    load() {
      if (!asked) void enqueue({ kind: 'read' });
    },
    refresh: () => enqueue({ kind: 'read' }),
    add: (input) => enqueue({ kind: 'add', input }),
    setQuantity: (lineId, quantity) => enqueue({ kind: 'change', lineId, quantity }),
    setNote: (note) => enqueue({ kind: 'note', note }),
    applyDiscountCode: (code) => enqueue({ kind: 'discount', code, applied: true }),
    removeDiscountCode: (code) => enqueue({ kind: 'discount', code, applied: false }),
    dismissNotices() {
      keepNotices([]);
      publish({ notices: [] });
    },
    open() {
      const [show] = drawers;
      if (show === undefined) environment.go(cartUrl(CART_PAGE, environment.search()));
      else show();
    },
    onOpen(show) {
      drawers.add(show);
      return () => {
        drawers.delete(show);
      };
    },
  };
}

const EMPTY: ShownCart = {
  lines: [],
  itemCount: 0,
  subtotal: '',
  discount: null,
  discountCodes: [],
  automaticDiscounts: [],
  total: '',
  taxesIncluded: false,
  isPrepared: false,
  note: '',
  checkoutReady: false,
  announcement: '',
  notices: [],
};
