// Platform staff, whom only the command line makes (docs/operations/platform-cli.md).
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { appCode } from './authenticator.ts';
import { merchantCall, signedUpMerchant } from './merchant.ts';

export interface StaffMember {
  readonly email: string;
  /** Of their authenticator app. */
  readonly secret: string;
}

/** An account with a second factor and a role on the platform. */
export async function platformStaff(email: string, role: string): Promise<StaffMember> {
  const account = await signedUpMerchant(email);
  const { secret } = await merchantCall(account, 'POST', '/auth/v1/mfa/enroll', {});
  const staff = { email, secret: String(secret) };
  // The code of the step before, so that the one of now is still unused.
  await merchantCall(account, 'POST', '/auth/v1/mfa/verify', { code: appCode(staff.secret, -1) });
  await promisify(execFile)(
    process.execPath,
    ['scripts/platform.ts', 'staff', 'grant', email, role],
    {
      cwd: join(import.meta.dirname, '../../apps/api'),
    },
  );
  return staff;
}
