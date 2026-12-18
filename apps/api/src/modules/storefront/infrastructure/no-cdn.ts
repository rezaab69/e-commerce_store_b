// The `CdnProvider` while no CDN is chosen (P3.9.3): hosting and domains (decisions D3 and D4) are
// open, and the platform may not depend on a hosted service yet (P0-WP8's note). Pages already
// carry the cache policy and the tag a CDN needs (storefront §8); a purge reaches nothing.
import type { CdnProvider } from '../application/ports.ts';

export class NoCdn implements CdnProvider {
  purge(): Promise<void> {
    return Promise.resolve();
  }
}
