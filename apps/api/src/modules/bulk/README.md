# The bulk module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).

| Folder                 | Holds                                                              | Must not                                          |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------------- |
| `domain/`              | Entities, value objects, domain services, events, invariants       | Import frameworks, the ORM, or anything doing I/O |
| `application/`         | One use case per command or query; the ports the module needs      | Know about HTTP or SQL                            |
| `application/formats/` | The CSV formats, ours and other platforms', named by the contracts | Know about HTTP or SQL                            |
| `infrastructure/`      | Repositories and provider adapters                                 | Contain business rules                            |
| `interface/`           | Controllers bound to contracts, job processors, event subscribers  | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## What it does

Imports and exports of products, stock and customers as CSV files (CAT-008, INV-006, CUS-005; P2-WP7, P6-WP1), run as bulk jobs in the worker (API design §6.2, §10.2; system architecture §10.2). The module owns only the `bulk_jobs` table and its files in object storage (`stores/{storeId}/bulk/{jobId}/input.csv`, `result.csv`, `errors.csv`). It reads and writes products through `CatalogTransfer`, images through `MediaImports` and `MediaAccess`, stock through `InventoryTransfer`, and customers through `CustomerTransfer`; images by URL come through the hardened fetcher (security §6.5).

- **A job's life:** an import is created `awaiting_file` with a pre-signed `PUT` for its file, and `start` queues it; an export is queued at once. The worker claims a job under a per-store advisory lock, at most two running per store; one over the cap is enqueued again 15 s later. A cancelled queued job ends at once; a running one stops between products.
- **Resuming:** an import writes each product and its position in one unit of work, so a retry skips what is done. An export starts again.
- **Dry run:** each product is written in a unit of work that is rolled back, so the summary and the error report are what the import would give; images are fetched and checked, never stored.
- **Many products changed alike** (`product_edit`, P8-WP7): status, type, tags and prices of chosen products, or of all that a filter of the list finds. The products are taken in the order they were made, those made after the job left alone; each is written with the job's `position` in one unit of work, so a retry never changes a price twice. Prices come from `changePrice` of `@sb/pricing`. A product that cannot be changed, for example because a price would fall below zero, is a row of the error report, and the others go on.
- **Everything at once** (`store_export`, DAT-002): one ZIP, `result.zip`, written straight into storage as it is read (`application/zip.ts`, ZIP64 for large ones). It has the CSV files of the other exports; `data/<table>.json` with every other record, an array of one JSON object a line, as the tables hold them (amounts in minor units, identifiers as UUIDs); `media/<id>-<name>`, the original files, by the identifier of `data/media.json`; and `manifest.json` with the layout's version, the time and the names. The records come from `apps/api/src/system/store-archive.ts`, the one place that reads every module's tables, through `StoreArchive`; it lists what stays behind: passwords, tokens, the credentials of providers. Each page is a unit of work of its own, so what changes meanwhile may be in one file and not in another. A file that storage lost is named in the error report.
- **Error report:** every row that failed, with its line, its item (handle, SKU or variant), the column and why; at most 10,000 rows are kept. A file that cannot be read at all fails the job with a reason: `file_missing`, `file_too_large`, `not_csv` (not UTF-8), `invalid_header`, `too_many_rows`.
- **Retention:** `scheduled.bulk_cleanup` deletes jobs and their files 7 days after creation, fails jobs that have not moved for an hour, and enqueues again jobs queued for an hour.

## The CSV files

UTF-8, comma-separated, with a header row; quoted fields as RFC 4180 has them, line breaks inside quotes included. Exports start with a byte order mark, so spreadsheet programs read UTF-8, and an import skips one. Column names are matched case aside, in any order; a column the file does not have leaves its field as it is, and an empty cell clears a field that may be empty. Unknown or repeated columns refuse the file (`invalid_header`). The admin's import dialog downloads a template: the header row of the columns below (`PRODUCT_CSV_COLUMNS`, `INVENTORY_CSV_COLUMNS`, `CUSTOMER_CSV_COLUMNS` in `@sb/contracts`).

Values are written the same way in every locale:

| Kind                                                                 | Written as                                                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Amounts                                                              | A decimal with a point and no grouping, in the store's currency, at most its decimals: `1234.5`                            |
| Yes or no                                                            | `true` or `false`; `yes`, `no`, `1` and `0` are read too                                                                   |
| Whole numbers                                                        | Digits only                                                                                                                |
| Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return | An export puts an apostrophe before it, so a spreadsheet does not run it as a formula; an import takes the apostrophe back |

### Products

One row per variant. The rows of a product follow each other and share its `Handle`; the product's own fields come from its first row, and later rows need only `Handle`, the option values and the variant's fields.

| Column                                                                      | Value                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Handle`                                                                    | Required. Finds the product (case aside); a new handle creates one                                                                                                                                    |
| `Title`                                                                     | Required for a new product                                                                                                                                                                            |
| `Description`                                                               | HTML, sanitized as the editor's rich text is                                                                                                                                                          |
| `Status`                                                                    | `draft`, `active` or `archived`                                                                                                                                                                       |
| `Vendor`, `Product Type`                                                    | Text                                                                                                                                                                                                  |
| `Tags`                                                                      | Separated by commas                                                                                                                                                                                   |
| `SEO Title`, `SEO Description`                                              | Text                                                                                                                                                                                                  |
| `Option1 Name` … `Option3 Name`                                             | On the product's first row; options in order, each name with its value column                                                                                                                         |
| `Option1 Value` … `Option3 Value`                                           | The variant's value of each option                                                                                                                                                                    |
| `Variant SKU`                                                               | Finds the variant; without one, the variant is found by its option values                                                                                                                             |
| `Variant Barcode`                                                           | Text                                                                                                                                                                                                  |
| `Variant Price`, `Variant Compare At Price`, `Variant Cost`                 | Amounts                                                                                                                                                                                               |
| `Variant Taxable`, `Variant Requires Shipping`, `Variant Inventory Tracked` | Yes or no                                                                                                                                                                                             |
| `Variant Weight (g)`, `Variant Low Stock Threshold`                         | Whole numbers                                                                                                                                                                                         |
| `Variant Inventory Policy`                                                  | `deny` (stop selling when out of stock) or `continue`                                                                                                                                                 |
| `Variant Image`                                                             | The position, from 1, of one of the product's images                                                                                                                                                  |
| `Image URLs`                                                                | The product's images, in order, separated by spaces: fetched over `https` or `http` from public addresses only, at most a media file's size; an image the library already has (by checksum) is reused |
| `Image IDs`                                                                 | The same images as `med_…` identifiers of the library, separated by spaces: the Nth identifier and the Nth URL are one image, and a ready identifier is used without fetching                         |

A product's variants in the file replace its variants: those matched keep their identity, the rest are new, and variants the file does not list are removed. A product that would not change is not written and counts as `unchanged`, so importing the same file again changes nothing. An export writes the product list's filters' products, oldest first, with both image columns, and imports back unchanged.

### Stock

| Column                   | Value                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `Location`               | A location's name (case aside); empty for the default location                                             |
| `Product`, `Variant`     | Written by exports; not read                                                                               |
| `SKU`                    | Finds the variant when `Variant ID` is empty; it must be the SKU of exactly one variant                    |
| `Variant ID`             | `var_…`; finds the variant                                                                                 |
| `On Hand`                | Required. The counted quantity, set as an adjustment with the reason `correction` in the variant's history |
| `Committed`, `Available` | Written by exports; not read                                                                               |

An import needs `On Hand` and `Variant ID` or `SKU`. A row whose quantity is already on hand is `unchanged`.

### Customers

One row per customer, found by `Email` (case aside); an unknown email is a new customer.

| Column                                      | Value                                                                                                            |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `Email`                                     | Required                                                                                                         |
| `First Name`, `Last Name`, `Phone`, `Note`  | Text                                                                                                             |
| `Language`                                  | A language tag, such as `fa`; an empty cell keeps what is known                                                  |
| `Accepts Marketing`                         | Yes or no; an empty cell says nothing of it                                                                      |
| `Marketing Consent At`                      | When the answer was given, in ISO 8601; not in the future                                                        |
| `Marketing Consent Source`                  | `checkout`, `account`, `newsletter`, `admin`, `import` or `email_link`; anything else is read as `import`        |
| `Tags`                                      | Separated by commas; they replace the customer's                                                                 |
| `Address First Name` … `Address Phone`      | The customer's default address, checked as its country needs it; one the customer already has is not added again |
| `Orders Count`, `Total Spent`, `Created At` | Written by exports; not read                                                                                     |

**Consent is preserved, never invented.** A file cannot undo a later decision: whoever unsubscribed stays unsubscribed unless the file names a later agreement with its time, and a "no" older than the store's own record is ignored. Importing the same file again changes nothing. A customer export needs `customers:export`, also to see the job and its file.

## Files of other platforms

A product or customer import takes `source: shopify` or `woocommerce` for the file that platform exports (DAT-001; P6-WP10). What each platform calls a column is in `packages/contracts/src/import-sources.ts`, which the admin and the worker share: Shopify's older and newer names, and WooCommerce's in English and Persian, since it writes them in the language of the site. `columns` maps a column by hand, for any source, the platform's own format included; `null` leaves one out. `amountsIn: toman` reads prices as ten rials each, for a store that sells in rials.

A mapping layer (`application/formats/shopify-products.ts`, `woocommerce-products.ts`, `foreign-customers.ts`) turns the file's rows into rows of the format above, which then go through the same checks; problems are told by the merchant's own column names. What is not carried over exactly is in the error report too, without failing its row, and so is each column that is not read and says something.

| What                       | Shopify                                                                                        | WooCommerce                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A product                  | The rows with its handle, together                                                             | A row, and a row per variation anywhere in the file, which names its parent by SKU or `id:`                           |
| Its handle                 | The same, so its address stays                                                                 | Made from its name; the second product of a name takes a number, as WordPress does                                    |
| Status                     | Active, but only if it was published online; unlisted is a draft                               | Published and not hidden is active; the rest are drafts                                                               |
| Type, tags                 | Its type, or the end of its category; its tags                                                 | The first category is the type; every category and its parents are tags, and `featured` for a featured one            |
| Price                      | The price, and the compare-at price when it is higher                                          | The sale price while the sale is on, with the regular one as compare-at                                               |
| Options                    | Its options; `Default Title` is none                                                           | The attributes its variations differ by. A variation for "any" value becomes a variant for each value                 |
| Other attributes, measures | –                                                                                              | A list at the end of the description, if shoppers saw them                                                            |
| Stock                      | On hand at the default location, **for products that are new**                                 | The same. A quantity that variations shared is on the first                                                           |
| Images                     | By position, with their alternative texts                                                      | In order; a variation's own is added                                                                                  |
| Customers                  | Names, phone, consent to email, tags, note, address; `Tax Exempt` becomes the tag `tax exempt` | The customer report, or a plugin's export with `billing_…` columns; consent is not in either, so nobody is subscribed |

A customer whose address is not complete, such as every one of WooCommerce's report, which has no street, is imported with the address in the note. An import of WooCommerce's products leaves `redirects-<day>.csv` as its result: from `/product/<name>` to each product's address here, in the format the redirects' import takes, at most 5,000 rows at a time.

### What is not carried over

- **Both:** collections (WooCommerce's categories come as tags), orders and the sums made of them, passwords, reviews, custom metadata (WooCommerce's titles and descriptions of the Yoast and Rank Math plugins are), consent to text messages, stock of locations other than the default.
- **Shopify:** gift cards, the feed of Google Shopping, the measures of parcels, unit prices, tax codes, all barcodes but the first, prices per market, metafields.
- **WooCommerce:** groups of products and products sold on another site, files to download, up-sells and cross-sells, shipping and tax classes, a purchase note, the order products were put in, the descriptions of single variations, and sales that have not started. Products whose old address did not follow their name need their redirect by hand.
- **Customers without an email address**, whom this platform cannot know.

### How much is

Counted over the cells that say something: not the empty ones, settings left as they were (`0`, `false`), bookkeeping of the old shop such as who packs a parcel, or sums of orders. `foreign-products.test.ts` holds the exports in `test-support/exports` to 95%. The platforms' own samples, read on 2026-12-25:

| File                                                                       | Cells read                                                                                |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Shopify, a store's product export (`product-csvs/apparel.csv`)             | 356 of 356 (100%)                                                                         |
| WooCommerce, `sample_products.csv`                                         | 428 of 444 (96.4%)                                                                        |
| Shopify, the template of customers                                         | 18 of 19 (94.7%): consent to text messages is the other                                   |
| Shopify, the newer template of products, which fills every column there is | 243 of 322 (75.5%): Google Shopping's feed and parcel measures are nearly all of the rest |
