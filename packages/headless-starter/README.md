# Headless starter kit

A shop of your own to start from: products, cart, checkout and order in React and Vite, with nothing but the Storefront API and its SDK. For merchants and agencies who want to build every page themselves.

## Start

1. Create a publishable key for the store with `createPublishableKey` of the Admin API. Name the address of your site in `allowedOrigins`, `http://localhost:5180` while you develop: payments return only to addresses the key names.
2. Copy `.env.example` to `.env` and fill in the address of the API and the key. Both are public.
3. Run `pnpm --filter @sb/headless-starter dev` and open `http://localhost:5180`.

`pnpm --filter @sb/headless-starter build` writes the site to `dist/`. Serve `index.html` for every address without a file.

## What is where

| File | Holds |
| --- | --- |
| `src/shop.ts` | The cart and the checkout, without a framework. Keep it, whatever you build the pages with |
| `src/pages/` | The pages. Replace them |
| `src/text.ts` | Every word the shop says |
| `src/money.ts`, `src/countries.ts` | Amounts and country names in the store's language |
| `src/navigation.tsx` | Moving between pages. Take your framework's router when the shop grows |

## Good to know

- Every amount comes from the API. Do not add up amounts yourself.
- The cart's token is a secret of the shopper's browser, and so is the address of an order.
- Card data never comes to your site. A payment provider asks for it on its own page.
- The kit asks no visitor for consent, because it measures nothing. Add a consent dialog before you add anything that does.
- Search engines see pages that a browser renders less reliably than pages from a server. Use a framework that renders on the server when that matters to you.
