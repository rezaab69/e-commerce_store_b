// Notifications in the Admin API (P4.10.5; API design §10.2; NTF-001). The tenant interceptor admits
// the caller to the store, checks the route's permission and opens the store's unit of work. The
// audit log says which test was sent and what was chosen, never an address.
import { Controller, Inject } from '@nestjs/common';
import {
  getEmailTemplate,
  getNotificationPreferences,
  listEmailMessages,
  listNotificationTemplates,
  previewEmailTemplate,
  previewNotification,
  replaceEmailTemplate,
  restoreEmailTemplate,
  type RouteInput,
  type RouteReplyBody,
  sendTestNotification,
  updateNotificationPreferences,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { type EmailPreview, ManageNotifications } from '../application/managing.ts';
import type { EmailRecord } from '../application/ports.ts';
import type { EditableTemplate } from '../application/templates.ts';
import type { NotificationType } from '../domain/notification.ts';

type EmailBody = RouteReplyBody<typeof sendTestNotification, 200>;
type TemplateBody = RouteReplyBody<typeof getEmailTemplate, 200>;
type PreviewBody = RouteReplyBody<typeof previewNotification, 200>;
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

const templateBody = ({ variables, updatedAt, ...template }: EditableTemplate): TemplateBody => ({
  ...template,
  variables: [...variables],
  updatedAt: updatedAt?.toISOString() ?? null,
});

function previewBody(
  type: NotificationType,
  { from, replyTo, subject, html, text }: EmailPreview,
): PreviewBody {
  return { type, from, replyTo, subject, html, text };
}

/** The member of staff who asks: every caller of these routes is one. */
function callerOf({ actor }: StoreContext) {
  invariant(actor.kind === 'user', 'A person calls the Admin API');
  return actor;
}

/** Only an owner may hand the store over (security §5.1). */
const isOwner = ({ permissions }: ReturnType<typeof callerOf>): boolean =>
  permissions.has('store:transfer');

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
  async templates(): Promise<RouteReplyBody<typeof listNotificationTemplates, 200>> {
    const templates = await this.#notifications.templates();
    return {
      data: templates.map(({ customizedLocales, ...template }) => ({
        ...template,
        customizedLocales: [...customizedLocales],
      })),
    };
  }

  @Endpoint(previewNotification)
  async preview(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params: { type }, query }: RouteInput<typeof previewNotification>,
  ): Promise<PreviewBody> {
    return previewBody(type, await this.#notifications.preview(storeId, type, query.locale));
  }

  @Endpoint(previewEmailTemplate)
  async previewDraft(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params: { type, locale }, body }: RouteInput<typeof previewEmailTemplate>,
  ): Promise<PreviewBody> {
    const preview = await this.#notifications.previewOf(storeId, type, locale, body);
    return previewBody(type, orProblem(preview));
  }

  @Endpoint(getEmailTemplate)
  async template(
    @ContractInput() { params: { type, locale } }: RouteInput<typeof getEmailTemplate>,
  ): Promise<TemplateBody> {
    return templateBody(orProblem(await this.#notifications.words.get(type, locale)));
  }

  @Endpoint(replaceEmailTemplate)
  async replaceTemplate(
    @ContractInput()
    { params: { type, locale }, body, expectedVersion }: RouteInput<typeof replaceEmailTemplate>,
  ): Promise<TemplateBody> {
    const outcome = orProblem(
      await this.#notifications.words.replace(type, locale, expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict(templateBody(outcome.current));
    noteAudit({ type, locale: outcome.template.locale });
    return templateBody(outcome.template);
  }

  @Endpoint(restoreEmailTemplate)
  async restoreTemplate(
    @ContractInput() { params: { type, locale } }: RouteInput<typeof restoreEmailTemplate>,
  ): Promise<TemplateBody> {
    const restored = orProblem(await this.#notifications.words.restore(type, locale));
    noteAudit({ type, locale: restored.locale });
    return templateBody(restored);
  }

  @Endpoint(sendTestNotification)
  async sendTest(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params: { type }, query }: RouteInput<typeof sendTestNotification>,
  ): Promise<EmailBody> {
    const { userId } = callerOf(store);
    const account = (await this.#accounts.byIds([userId])).get(userId);
    if (account === undefined) throw new AppErrorException(notFoundError('Account'));
    const sent = orProblem(await this.#notifications.sendTest(type, account.email, query.locale));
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
    const caller = callerOf(store);
    return this.#notifications.choicesOf(caller.userId, isOwner(caller));
  }

  @Endpoint(updateNotificationPreferences)
  async choose(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof updateNotificationPreferences>,
  ): Promise<PreferencesBody> {
    const caller = callerOf(store);
    const chosen = await this.#notifications.choose(caller.userId, isOwner(caller), body);
    noteAudit(chosen);
    return chosen;
  }
}
