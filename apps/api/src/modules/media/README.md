# The media module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the media library of each store, the files in object storage and their delivery through imgproxy ([system architecture §12](../../../../../docs/architecture/01-system-architecture.md#12-media)). It serves `/admin/v1/stores/{storeId}/media` and owns the tables `tenant.media` and `tenant.media_storage_usage` ([data model §4](../../../../../docs/architecture/03-data-model.md)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern    | Where                                                                                                | Rule                                                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Slots      | `application/library.ts` (`CreateUpload`), `domain/upload-rules.ts`, `infrastructure/s3-object-storage.ts` | Declared type and size checked by the contract (SVG at most 2 MiB here); a `pending` record; a `PUT` URL signed for the type and length, valid 15 minutes; the file name kept as its last segment without control characters                                                         |
| Inspection | `application/inspection.ts`, `interface/media-jobs.processor.ts`                                     | Completing makes the media `processing` and queues `media.inspect` after commit. The job reads the file between two units of work, never inside one; judges it by its bytes (`judgeFile`); sanitizes SVG (`infrastructure/dompurify-svg-sanitizer.ts`); ends `ready` or `failed` |
| Delivery   | `application/views.ts`, `domain/renditions.ts`, `infrastructure/imgproxy-image-transformer.ts`       | Signed imgproxy URLs only: a thumbnail cropped at the focal point and WebP widths up to the original's; originals stay private                                                                                                                                                       |
| Library    | `application/library.ts`, `interface/media.controller.ts`                                            | Keyset pages sorted by creation or file name; search in file name and alternative text; versioned updates and deletes; deleting media in use needs `confirm=true` (uses are counted from P2-WP2 on)                                                                                    |
| Cleanup    | `application/cleanup.ts`, `domain/cleanup.ts`                                                        | Nightly per store: files of deleted media, then their rows; uploads abandoned for a day; failed ones after a day; inspections waiting an hour asked for again                                                                                                                       |
| Usage      | `infrastructure/postgres-media-repository.ts`                                                        | `media_storage_usage` holds the bytes and files of ready media, moved in the transaction of the change                                                                                                                                                                             |

The HTTP process uses `MediaModule`; the worker uses `MediaWorkerModule` (`media.inspect`, `media.cleanup` and the nightly `scheduled.media_cleanup`, which takes the store list from the tenancy module's `StoreDirectory`).

Tests: `domain/media-domain.test.ts` and `application/media.test.ts` run the rules and use cases against the in-memory adapters of `test-support/testbed.ts` with the real probe and sanitizer; `test-support/corpus.ts` is the upload security corpus (testing strategy §5.6); `infrastructure/adapters.test.ts` covers the URL signer, the probe and the queue; `media.int.test.ts` runs uploads end to end against PostgreSQL, Valkey, RustFS, imgproxy and the worker.
