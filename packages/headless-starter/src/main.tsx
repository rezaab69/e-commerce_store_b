import { createStorefrontClient } from '@sb/sdk/storefront';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.tsx';
import { Shop } from './shop.ts';
import './styles.css';

const { VITE_API_URL, VITE_PUBLISHABLE_KEY } = import.meta.env as Readonly<
  Record<string, string | undefined>
>;
const root = document.getElementById('root');
if (root === null || VITE_API_URL === undefined || VITE_PUBLISHABLE_KEY === undefined) {
  throw new Error('Set VITE_API_URL and VITE_PUBLISHABLE_KEY in .env');
}

const client = createStorefrontClient({
  baseUrl: VITE_API_URL,
  publishableKey: VITE_PUBLISHABLE_KEY,
});

createRoot(root).render(
  <StrictMode>
    <App shop={new Shop(client, localStorage)} />
  </StrictMode>,
);
