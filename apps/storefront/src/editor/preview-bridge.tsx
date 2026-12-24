'use client';
// Runs the editor's bridge (`bridge.ts`) in a preview page. Only the draft route tree renders it,
// so live pages load none of it.
import type { SettingsManifest } from '@sb/theme-sdk/document';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useTransition } from 'react';

import { type Bridge, startBridge } from './bridge.ts';

export function PreviewBridge({
  adminOrigin,
  schema,
}: {
  readonly adminOrigin: string;
  /** The theme's global settings that its styles read, as the manifest declares them. */
  readonly schema: SettingsManifest;
}): null {
  const router = useRouter();
  const address = `${usePathname()}?${useSearchParams().toString()}`;
  const bridgeRef = useRef<Bridge | null>(null);
  // Every rendering brings a new object: the bridge goes on with the one it started with.
  const schemaRef = useRef(schema);
  const [refreshing, startRefresh] = useTransition();

  useEffect(() => {
    const started = startBridge({
      view: window,
      adminOrigin,
      schema: schemaRef.current,
      refresh: () => {
        startRefresh(() => {
          router.refresh();
        });
      },
    });
    bridgeRef.current = started;
    return () => {
      started?.stop();
      bridgeRef.current = null;
    };
  }, [adminOrigin, router]);

  // After the bridge has started, and again for every address the page takes without loading.
  useEffect(() => {
    bridgeRef.current?.announce();
  }, [address]);

  // The transition ends when the page the server rendered again is shown.
  useEffect(() => {
    if (!refreshing) bridgeRef.current?.refreshed();
  }, [refreshing]);

  return null;
}
