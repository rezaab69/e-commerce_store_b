# The bulk module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## What it does

Imports and exports of products and stock as CSV files (CAT-008, INV-006; P2-WP7), run as bulk jobs in the worker (API design §6.2, §10.2; system architecture §10.2). The module owns only the `bulk_jobs` table and its files in object storage (`stores/{storeId}/bulk/{jobId}/input.csv`, `result.csv`, `errors.csv`). It reads and writes products through `CatalogTransfer`, images through `MediaImports` and `MediaAccess`, and stock through `InventoryTransfer`; images by URL come through the hardened fetcher (security §6.5).

- **A job's life:** an import is created `awaiting_file` with a pre-signed `PUT` for its file, and `start` queues it; an export is queued at once. The worker claims a job under a per-store advisory lock, at most two running per store; one over the cap is enqueued again 15 s later. A cancelled queued job ends at once; a running one stops between products.
- **Resuming:** an import writes each product and its position in one unit of work, so a retry skips what is done. An export starts again.
- **Dry run:** each product is written in a unit of work that is rolled back, so the summary and the error report are what the import would give; images are fetched and checked, never stored.
- **Error report:** every row that failed, with its line, its item (handle, SKU or variant), the column and why; at most 10,000 rows are kept. A file that cannot be read at all fails the job with a reason: `file_missing`, `file_too_large`, `not_csv` (not UTF-8), `invalid_header`, `too_many_rows`.
- **Retention:** `scheduled.bulk_cleanup` deletes jobs and their files 7 days after creation, fails jobs that have not moved for an hour, and enqueues again jobs queued for an hour.

## The CSV files

UTF-8, comma-separated, with a header row; quoted fields as RFC 4180 has them, line breaks inside quotes included. Exports start with a byte order mark, so spreadsheet programs read UTF-8, and an import skips one. Column names are matched case aside, in any order; a column the file does not have leaves its field as it is, and an empty cell clears a field that may be empty. Unknown or repeated columns refuse the file (`invalid_header`). The admin's import dialog downloads a template: the header row of the columns below (`PRODUCT_CSV_COLUMNS`, `INVENTORY_CSV_COLUMNS` in `@sb/contracts`).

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
