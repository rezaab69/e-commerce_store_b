import './styles.css';

import { createUuidV7Generator } from '@sb/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { createAdminApi } from './api.ts';
import { App } from './app.tsx';
import { env } from './env.ts';
import { loadLanguage, preferredLocale, SOURCE_LANGUAGE } from './i18n/locales.ts';
import { createAdminQueryClient } from './query-client.ts';
import { createAppRouter } from './router.ts';
import { startAppearance } from './shell/appearance.ts';
import { createStepUp } from './step-up.ts';

startAppearance();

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

const root = createRoot(container);

// In the language of this browser from the first page on; in English when that cannot be fetched.
// Not awaited at the top level: no chunk may import from an entry that waits, so the bundler would
// take the whole first load apart (NFR-PERF-05).
void loadLanguage(preferredLocale())
  .catch(() => SOURCE_LANGUAGE)
  .then((language) => {
    root.render(
      <StrictMode>
        <App router={router} queryClient={queryClient} language={language} />
      </StrictMode>,
    );
  });
