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

## Caching

Answers about the catalog have an `ETag`. Send it as `If-None-Match`, and you get `304` without a body while nothing changed.

The [reference of the Storefront API](reference/storefront) has every operation.
