import './styles.css';

import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { createAdminApi } from './api.ts';
import { App } from './app.tsx';
import { env } from './env.ts';
import { createAppRouter } from './router.ts';

const queryClient = new QueryClient();
const router = createAppRouter({ queryClient, api: createAdminApi(env.VITE_API_BASE_URL) });

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no element with the id "root"');

createRoot(container).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} />
  </StrictMode>,
);
