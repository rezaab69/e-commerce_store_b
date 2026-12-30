// Adapters of the bulk module's ports: its files in the shared object storage, images through the
// hardened outbound fetcher (security §6.5), the store's currency from the registry, and the
// catalog, media and inventory modules through their public interfaces.
import { MEDIA_MAX_BYTES } from '@sb/contracts';
import {
  type CurrencyCode,
  currencyExponent,
  err,
  isCurrencyCode,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { OutboundFetcher, OutboundRefused } from '../../../runtime/security/outbound-fetcher.ts';
import type { S3ObjectStorage } from '../../../runtime/storage/s3-object-storage.ts';
import type { MediaAccess, MediaImports } from '../../media/index.ts';
import type { StoreDirectory } from '../../tenancy/index.ts';
import type {
  BulkFiles,
  BulkMedia,
  FileWriter,
  ImageFetcher,
  InStore,
  StoreCurrency,
} from '../application/ports.ts';

export class StorageBulkFiles implements BulkFiles {
  readonly #storage: S3ObjectStorage;

  constructor(storage: S3ObjectStorage) {
    this.#storage = storage;
  }

  uploadTarget(
    key: string,
    byteSize: number,
    expiresInSeconds: number,
  ): ReturnType<BulkFiles['uploadTarget']> {
    return this.#storage.uploadTarget(key, 'text/csv', byteSize, expiresInSeconds);
  }

  downloadUrl(key: string, filename: string, expiresInSeconds: number): Promise<string> {
    return this.#storage.downloadUrl(key, filename, expiresInSeconds);
  }

  open(key: string): ReturnType<BulkFiles['open']> {
    return this.#storage.stream(key);
  }

  writer(key: string): FileWriter {
    const type = key.endsWith('.zip') ? 'application/zip' : 'text/csv; charset=utf-8';
    return this.#storage.writer(key, type);
  }

  remove(keys: readonly string[]): Promise<void> {
    return this.#storage.remove(keys);
  }
}

/** Images as an import fetches them: public addresses only, at most a media file's size. */
export class OutboundImageFetcher implements ImageFetcher {
  readonly #fetcher: Pick<OutboundFetcher, 'fetch'>;

  constructor(fetcher: Pick<OutboundFetcher, 'fetch'> = new OutboundFetcher()) {
    this.#fetcher = fetcher;
  }

  async fetch(url: string): Promise<Result<Uint8Array, string>> {
    try {
      const response = await this.#fetcher.fetch(url, {
        maxBytes: MEDIA_MAX_BYTES,
        // Product files often name images on plain HTTP; the address rules still apply.
        allowHttp: true,
        accept: 'image/*',
      });
      return ok(response.bytes);
    } catch (error) {
      if (error instanceof OutboundRefused) return err(error.reason);
      throw error;
    }
  }
}

export class RegistryStoreCurrency implements StoreCurrency {
  readonly #stores: Pick<StoreDirectory, 'currencyOf'>;

  constructor(stores: Pick<StoreDirectory, 'currencyOf'>) {
    this.#stores = stores;
  }

  async of(storeId: Uuid): Promise<CurrencyCode> {
    const code = await this.#stores.currencyOf(storeId);
    if (code === null || !isCurrencyCode(code)) throw new Error(`Store ${storeId} has no currency`);
    return code;
  }

  async exponentOf(storeId: Uuid): Promise<number> {
    return currencyExponent(await this.of(storeId));
  }
}

export class LibraryMedia implements BulkMedia {
  readonly #imports: MediaImports;
  readonly #access: MediaAccess;

  constructor(imports: MediaImports, access: MediaAccess) {
    this.#imports = imports;
    this.#access = access;
  }

  checkImage(bytes: Uint8Array): ReturnType<BulkMedia['checkImage']> {
    return this.#imports.checkImage(bytes);
  }

  findByContent(bytes: Uint8Array): Promise<Uuid | null> {
    return this.#imports.findByContent(bytes);
  }

  async readyImages(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    return new Set((await this.#access.usableImages(ids)).keys());
  }

  filesPage(after: Uuid | null, limit: number): ReturnType<BulkMedia['filesPage']> {
    return this.#access.filesPage(after, limit);
  }

  importImage(
    storeId: Uuid,
    file: { readonly bytes: Uint8Array; readonly filename: string },
    inStore: InStore,
  ): ReturnType<BulkMedia['importImage']> {
    return this.#imports.importImage(storeId, file, inStore);
  }
}
