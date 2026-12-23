// What the emails of a store need of other modules, through their public interfaces: its profile and
// staff (tenancy), its address (domains), and the logo and color of its published theme (themes,
// media).
import type { Uuid } from '@sb/core';

import type { DomainDirectory } from '../../domains/index.ts';
import type { MediaAccess } from '../../media/index.ts';
import type { StoreDirectory, StoreSender, StoreStaff } from '../../tenancy/index.ts';
import { type ShownThemes, themeLook } from '../../themes/index.ts';
import type { StoreSource } from '../application/ports.ts';
import type { StoreLook } from '../domain/notification.ts';

/** The buttons of a store whose theme names no color, as the platform's own emails have them. */
const COLOR = '#1f4ed8';
const TEXT_COLOR = '#ffffff';

/** At most; a picture of twice the size stays sharp on every screen. */
const LOGO_WIDTH = 200;
const LOGO_HEIGHT = 80;

interface Sources {
  readonly stores: Pick<StoreDirectory, 'publicStore'>;
  readonly domains: Pick<DomainDirectory, 'primaryHostname'>;
  readonly themes: ShownThemes;
  readonly media: Pick<MediaAccess, 'views'>;
  readonly sender: StoreSender;
  readonly staff: StoreStaff;
  /** `https://{domain}` (`STOREFRONT_URL`). */
  readonly storefrontUrl: string;
}

export function storeSource(sources: Sources): StoreSource {
  const { stores, domains, themes, media, sender, staff, storefrontUrl } = sources;

  async function logo(id: Uuid | null): Promise<StoreLook['logo']> {
    const image = id === null ? undefined : (await media.views([id])).get(id);
    const sizes = image?.image?.sizes ?? [];
    if (image === undefined || image.width === null || image.height === null) return null;
    const picture = sizes.find(({ width }) => width >= LOGO_WIDTH * 2) ?? sizes.at(-1);
    if (picture === undefined) return null;
    const scale = Math.min(LOGO_WIDTH / image.width, LOGO_HEIGHT / image.height, 1);
    return {
      url: picture.url,
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
    };
  }

  return {
    look: async (storeId) => {
      const [store, hostname] = await Promise.all([
        stores.publicStore(storeId),
        domains.primaryHostname(storeId),
      ]);
      if (store === null || hostname === null) return null;
      const { accent, accentText, logoId } = await themeLook(themes);
      return {
        storeName: store.name,
        url: storefrontUrl.replace('{domain}', hostname),
        locale: store.defaultLocale,
        timeZone: store.timezone,
        currencyCode: store.currencyCode,
        logo: await logo(logoId),
        color: accent ?? COLOR,
        textColor: accent === null ? TEXT_COLOR : (accentText ?? TEXT_COLOR),
      };
    },
    sender: () => sender.current(),
    staff: (storeId) => staff.withPermission(storeId, 'orders:read'),
  };
}
