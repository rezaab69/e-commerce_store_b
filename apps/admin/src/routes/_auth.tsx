import { createFileRoute, Outlet } from '@tanstack/react-router';
import type { JSX } from 'react';

import { AuthFrame } from '../components/auth-layout.tsx';

/** The public pages: sign-up, sign-in, the links of account emails, invitations. */
export const Route = createFileRoute('/_auth')({ component: AuthLayout });

function AuthLayout(): JSX.Element {
  return (
    <AuthFrame>
      <Outlet />
    </AuthFrame>
  );
}
