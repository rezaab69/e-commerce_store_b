'use client';
// Runs the editor's bridge (`bridge.ts`) in a preview page. Only the draft route tree renders it,
// so live pages load none of it.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { type Bridge, startBridge } from './bridge.ts';

export function PreviewBridge({ adminOrigin }: { readonly adminOrigin: string }): null {
  const router = useRouter();
  const address = `${usePathname()}?${useSearchParams().toString()}`;
  const bridgeRef = useRef<Bridge | null>(null);

  useEffect(() => {
    const started = startBridge({
      view: window,
      adminOrigin,
      refresh: () => {
        router.refresh();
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

  return null;
}
