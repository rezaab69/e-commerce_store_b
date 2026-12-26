// The preference page's side of the Storefront API (API design §10.3; MKT-003): the token of a
// marketing email's link is all it takes, and it is good for that customer of that store alone.
import { Controller, Inject } from '@nestjs/common';
import {
  getEmailPreferences,
  type RouteInput,
  type RouteReplyBody,
  updateEmailPreferences,
} from '@sb/contracts';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { EmailPreferences } from '../application/email-preferences.ts';

type PreferencesBody = RouteReplyBody<typeof getEmailPreferences, 200>;

@Controller()
export class EmailPreferencesController {
  readonly #units: UnitOfWork;
  readonly #preferences: EmailPreferences;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(EmailPreferences) preferences: EmailPreferences,
  ) {
    this.#units = units;
    this.#preferences = preferences;
  }

  @Endpoint(getEmailPreferences)
  async get(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getEmailPreferences>,
  ): Promise<PreferencesBody> {
    return orProblem(
      await this.#units.run(context, () => this.#preferences.get(context.storeId, params.token)),
    );
  }

  @Endpoint(updateEmailPreferences)
  async update(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof updateEmailPreferences>,
  ): Promise<PreferencesBody> {
    return orProblem(
      await this.#units.run(context, () =>
        this.#preferences.set(context.storeId, params.token, body.marketing),
      ),
    );
  }
}
