// Notifications in the Admin API (P4.10.5; API design §10.2; NTF-001). The tenant interceptor admits
// the caller to the store, checks the route's permission and opens the store's unit of work. The
// audit log says which test was sent and what was chosen, never an address.
import { Controller, Inject } from '@nestjs/common';
import {
  getNotificationPreferences,
  listEmailMessages,
  listNotificationTemplates,
  previewNotification,
  type RouteInput,
  type RouteReplyBody,
  sendTestNotification,
  updateNotificationPreferences,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { ManageNotifications } from '../application/managing.ts';
import type { EmailRecord } from '../application/ports.ts';

type EmailBody = RouteReplyBody<typeof sendTestNotification, 200>;
type PreferencesBody = RouteReplyBody<typeof getNotificationPreferences, 200>;

const LOG_SORT = 'createdAt:desc';
const LOG_POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function emailBody(email: EmailRecord): EmailBody {
  const { id, type, isTest, toEmail, subject, status, error, related, createdAt, sentAt } = email;
  return {
    id: encodeTypeId(ID_PREFIXES.emailMessage, id),
    type,
    test: isTest,
    to: toEmail,
    subject,
    status,
    error,
    orderId: related?.type === 'order' ? encodeTypeId(ID_PREFIXES.order, related.id) : null,
    createdAt: createdAt.toISOString(),
    sentAt: sentAt?.toISOString() ?? null,
  };
}

/** The member of staff who asks: every caller of these routes is one. */
function callerOf({ actor }: StoreContext) {
  invariant(actor.kind === 'user', 'A person calls the Admin API');
  return actor;
}

@Controller()
export class NotificationsController {
  readonly #notifications: ManageNotifications;
  readonly #accounts: IdentityAccounts;

  constructor(
    @Inject(ManageNotifications) notifications: ManageNotifications,
    @Inject(IdentityAccounts) accounts: IdentityAccounts,
  ) {
    this.#notifications = notifications;
    this.#accounts = accounts;
  }

  @Endpoint(listNotificationTemplates)
  templates(): RouteReplyBody<typeof listNotificationTemplates, 200> {
    return { data: [...this.#notifications.templates()] };
  }

  @Endpoint(previewNotification)
  async preview(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params: { type } }: RouteInput<typeof previewNotification>,
  ): Promise<RouteReplyBody<typeof previewNotification, 200>> {
    const { from, replyTo, subject, html, text } = await this.#notifications.preview(storeId, type);
    return { type, from, replyTo, subject, html, text };
  }

  @Endpoint(sendTestNotification)
  async sendTest(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params: { type } }: RouteInput<typeof sendTestNotification>,
  ): Promise<EmailBody> {
    const { userId } = callerOf(store);
    const account = (await this.#accounts.byIds([userId])).get(userId);
    if (account === undefined) throw new AppErrorException(notFoundError('Account'));
    const sent = orProblem(await this.#notifications.sendTest(type, account.email));
    noteAudit({ type });
    return emailBody(sent);
  }

  @Endpoint(listEmailMessages)
  async messages(
    @ContractInput() { query }: RouteInput<typeof listEmailMessages>,
  ): Promise<RouteReplyBody<typeof listEmailMessages, 200>> {
    const position = orProblem(decodeCursor(query.cursor, LOG_SORT, LOG_POSITION));
    const emails = await this.#notifications.messages({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: position === null ? null : { at: position[0], id: position[1] as Uuid },
      status: query.status,
      type: query.type,
    });
    const page = pageOf(emails, query.limit, LOG_SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: page.data.map(emailBody), page: page.page };
  }

  @Endpoint(getNotificationPreferences)
  async preferences(@CurrentStore() store: StoreContext): Promise<PreferencesBody> {
    const { userId, permissions } = callerOf(store);
    // Only an owner may hand the store over (security §5.1).
    const owner = permissions.has('store:transfer');
    return { newOrder: await this.#notifications.wantsNewOrders(userId, owner) };
  }

  @Endpoint(updateNotificationPreferences)
  async choose(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body: { newOrder } }: RouteInput<typeof updateNotificationPreferences>,
  ): Promise<PreferencesBody> {
    await this.#notifications.choose(callerOf(store).userId, newOrder);
    noteAudit({ newOrder });
    return { newOrder };
  }
}
