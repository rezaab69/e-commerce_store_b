// The platform module's `StaffAccess`: the staff member of a request, from the console's cookie.
import { Inject, Injectable } from '@nestjs/common';
import { CONSOLE_COOKIE } from '@sb/contracts';
import { type AppError, ok, type Result } from '@sb/core';

import type { StaffAccess, StaffContext } from '../../../runtime/tenant/staff-context.ts';
import { readCookie, type StaffAccount } from '../../identity/index.ts';
import type { StaffSessions } from '../application/staff-sessions.ts';
import { STAFF_SESSIONS } from '../platform.tokens.ts';

@Injectable()
export class PlatformStaffAccess implements StaffAccess {
  readonly #sessions: Pick<StaffSessions<StaffAccount>, 'resolve'>;

  constructor(@Inject(STAFF_SESSIONS) sessions: Pick<StaffSessions<StaffAccount>, 'resolve'>) {
    this.#sessions = sessions;
  }

  async resolve(
    request: Parameters<StaffAccess['resolve']>[0],
  ): Promise<Result<StaffContext, AppError>> {
    const found = await this.#sessions.resolve(readCookie(request.headers.cookie, CONSOLE_COOKIE));
    if (!found.ok) return found;
    const { account, role } = found.value;
    return ok({ userId: account.id, email: account.email, role });
  }
}
