import './styles.css';

import { createUuidV7Generator } from '@sb/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { createAdminApi } from './api.ts';
import { App } from './app.tsx';
import { env } from './env.ts';
import { createAdminQueryClient } from './query-client.ts';
import { createAppRouter } from './router.ts';
import { createStepUp } from './step-up.ts';

const { queryClient, setHandlers } = createAdminQueryClient();
const stepUp = createStepUp();
const router = createAppRouter({
  queryClient,
  api: stepUp.wrap(createAdminApi(env.VITE_API_BASE_URL)),
  stepUp,
  setApiErrorHandlers: setHandlers,
  ids: createUuidV7Generator(),
});

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no element with the id "root"');

createRoot(container).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} />
  </StrictMode>,
);
