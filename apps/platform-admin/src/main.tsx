import './styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { createConsoleApi } from './api.ts';
import { App } from './app.tsx';
import { createConsoleQueryClient } from './query-client.ts';
import { createAppRouter } from './router.ts';

const queryClient = createConsoleQueryClient();
const router = createAppRouter({ api: createConsoleApi(), queryClient });

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no element with the id "root"');

createRoot(container).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} />
  </StrictMode>,
);
