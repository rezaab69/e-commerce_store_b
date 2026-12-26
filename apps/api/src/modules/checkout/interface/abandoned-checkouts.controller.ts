// The list of abandoned checkouts (CHK-010; P6.3.3): the carts of the cart module, with the orders
// they became, which is why it is here, above both. The tenant interceptor has admitted the caller
// and opened the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import { listAbandonedCheckouts, type RouteInput, type RouteReplyBody } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { z } from 'zod';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { AbandonedCarts } from '../../cart/index.ts';
import { OrderLookups } from '../../orders/index.ts';

const SORT = '-abandonedAt';
const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

@Controller()
export class AbandonedCheckoutsController {
  readonly #carts: Pick<AbandonedCarts, 'list'>;
  readonly #orders: Pick<OrderLookups, 'ofCarts'>;

  constructor(
    @Inject(AbandonedCarts) carts: Pick<AbandonedCarts, 'list'>,
    @Inject(OrderLookups) orders: Pick<OrderLookups, 'ofCarts'>,
  ) {
    this.#carts = carts;
    this.#orders = orders;
  }

  @Endpoint(listAbandonedCheckouts)
  async list(
    @ContractInput() { query }: RouteInput<typeof listAbandonedCheckouts>,
  ): Promise<RouteReplyBody<typeof listAbandonedCheckouts, 200>> {
    const after = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const carts = await this.#carts.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { at: after[0], id: after[1] as Uuid },
      status: query.status ?? null,
    });
    const { data, page } = pageOf(carts, query.limit, SORT, ({ abandonedAt, id }) => [
      abandonedAt.toISOString(),
      id,
    ]);
    const orders = await this.#orders.ofCarts(
      data.filter(({ isCompleted }) => isCompleted).map(({ id }) => id),
    );
    return {
      data: data.map((cart) => {
        const order = orders.get(cart.id);
        return {
          id: encodeTypeId(ID_PREFIXES.cart, cart.id),
          email: cart.email,
          customerName: cart.customerName,
          status: cart.status,
          lines: cart.lines.map(({ title, variantTitle, quantity }) => ({
            title,
            variantTitle,
            quantity,
          })),
          value: cart.value,
          recoveryEmail: cart.recoveryEmail ?? 'pending',
          openedAt: cart.openedAt?.toISOString() ?? null,
          abandonedAt: cart.abandonedAt.toISOString(),
          order:
            order === undefined
              ? null
              : { ...order, id: encodeTypeId(ID_PREFIXES.order, order.id) },
        };
      }),
      page,
    };
  }
}
