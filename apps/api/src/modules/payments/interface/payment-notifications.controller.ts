// Where payment providers notify the platform (API design §10.4; commerce flows §5.3). The address
// names the store and the payment method, both checked against each other; the signature is what
// proves the sender.
import { Controller, Inject, Req } from '@nestjs/common';
import { receivePaymentNotification, type RouteInput } from '@sb/contracts';
import { decodeTypeId, type IdPrefix, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import type { FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { RawBody } from '../../../runtime/http/raw-body.ts';
import { PaymentNotifications } from '../application/notifications.ts';

function uuidOf(prefix: IdPrefix, id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Payment method'));
  return decoded.value;
}

@Controller()
export class PaymentNotificationsController {
  readonly #notifications: PaymentNotifications;

  constructor(@Inject(PaymentNotifications) notifications: PaymentNotifications) {
    this.#notifications = notifications;
  }

  @Endpoint(receivePaymentNotification)
  async receive(
    @ContractInput() { params }: RouteInput<typeof receivePaymentNotification>,
    @RawBody() body: Buffer,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    orProblem(
      await this.#notifications.receive(
        {
          storeId: uuidOf(ID_PREFIXES.store, params.storeId),
          actor: { kind: 'system', task: 'payment-notification' },
        },
        {
          provider: params.provider,
          methodId: uuidOf(ID_PREFIXES.paymentProvider, params.paymentProviderId),
          headers: request.headers,
          body,
        },
      ),
    );
  }
}
