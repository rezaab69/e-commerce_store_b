# Storefronts of your own

Read the catalog, fill a cart and lead shoppers to the checkout from any page or app.

The Storefront API shows what shoppers may see: published products and collections, search, menus and pages. It also keeps carts and signs shoppers in.

## Create a publishable key

Ask the Admin API for one, with a token that may change the store's settings: see `createPublishableKey` in the [reference](reference/admin). A key can be limited to the addresses of your own pages. Send it with every request:

```sh
curl "{API_URL}/storefront/v1/store" \
  --header "X-Publishable-Key: pk_…"
```

The key names the store, so no address has the store in it. A key used from a page it is not for answers `403`.

## Carts

Creating a cart answers its `id` and a `token`. The token is what proves the cart, and it is answered this once: keep both in the shopper's browser, and send the token as `X-Cart-Token` with every request about the cart.

Prices, discounts, shipping and tax are always calculated by the API. Show what it answers and never add up amounts yourself.

## Take a payment

Give the cart an email and an address, choose one of its shipping rates, and list the payment methods. What follows depends on the `flow` of the method:

- **`manual`**, such as cash on delivery: complete the checkout with `paymentMethodId`, and the answer has the order.
- **`redirect`**: create a payment session with a `returnUrl` and lead the shopper to its `redirectUrl`. When they come back, complete the checkout with `paymentSessionId` and the query of the address as `returnQuery`. The answer is `pending` while the provider does not know yet. Ask again after a few seconds.

`returnUrl` has to be on the store's own domain, or on an address the publishable key is limited to. So a site of your own needs a key with its address in `allowedOrigins`.

Your pages never see card data: the provider asks for it on its own page.

## Start from the starter kit

The headless starter kit is a small shop in React with all of this: products, cart, checkout and the order. Its `src/shop.ts` has the cart and the checkout without any framework, so you can keep it and replace every page. Ask us for the source while it has no public download.

## Caching

Answers about the catalog have an `ETag`. Send it as `If-None-Match`, and you get `304` without a body while nothing changed.

The [reference of the Storefront API](reference/storefront) has every operation.
