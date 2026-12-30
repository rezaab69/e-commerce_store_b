// An app's own page inside the admin (P8.3.3; ADR-027). The page is of another origin and has nothing
// of the admin: what it asks for comes as messages, each checked for its window, its origin and its
// shape, and it is answered at its own origin alone.
import { type AdminMessage, AppMessage } from '@sb/contracts/app-bridge';
import { textDirection } from '@sb/i18n';
import { useToast } from '@sb/ui';
import { useRouter } from '@tanstack/react-router';
import { type JSX, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocale } from 'use-intl';

import type { AdminApi } from '../api.ts';

export function AppFrame({
  api,
  storeId,
  installationId,
  name,
  embedUrl,
  onTitle,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly installationId: string;
  readonly name: string;
  readonly embedUrl: string;
  readonly onTitle: (title: string) => void;
}): JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const router = useRouter();
  const toast = useToast();
  const locale = useLocale();
  const [origin] = useState(() => new URL(embedUrl).origin);
  const send = (message: AdminMessage) => {
    frameRef.current?.contentWindow?.postMessage(message, origin);
  };
  const answerToken = async (id: string) => {
    try {
      const { token, expiresAt } = await api.createAppSessionToken({
        params: { storeId, appInstallationId: installationId },
      });
      send({ sb: 1, type: 'session-token', id, token, expiresAt });
    } catch {
      send({ sb: 1, type: 'refused', id });
    }
  };
  const receive = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== origin || event.source !== frameRef.current?.contentWindow) return;
    const message = AppMessage.safeParse(event.data);
    if (!message.success) return;
    switch (message.data.type) {
      case 'ready':
        send({ sb: 1, type: 'init', storeId, locale, direction: textDirection(locale) });
        return;
      case 'session-token':
        void answerToken(message.data.id);
        return;
      case 'title':
        onTitle(message.data.title);
        return;
      case 'toast':
        // Under the app's name: nobody should take it for a message of the admin.
        toast({
          title: name,
          description: message.data.text,
          tone: message.data.tone === 'error' ? 'danger' : 'success',
        });
        return;
      case 'navigate':
        router.history.push(`/stores/${storeId}${message.data.path}`);
    }
  });
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      receive(event);
    };
    window.addEventListener('message', listen);
    return () => {
      window.removeEventListener('message', listen);
    };
  }, []);
  return (
    <iframe
      ref={frameRef}
      title={name}
      src={embedUrl}
      // It may run its own page, but not take the admin's window elsewhere. It is another origin,
      // so it cannot reach the admin or lift the sandbox.
      // eslint-disable-next-line @eslint-react/dom-no-unsafe-iframe-sandbox
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
      referrerPolicy="origin"
      className="min-h-[70vh] w-full flex-1 rounded-lg border border-border bg-white"
    />
  );
}
