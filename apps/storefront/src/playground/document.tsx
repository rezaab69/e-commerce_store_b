// The document of the theme playground and of a theme's demo (storefront §16; P3.5.7, P5.8.4): `<html>`
// in the language and direction asked for, the style preset's settings as custom properties, its
// fonts and the theme's stylesheet.
import { textDirection } from '@sb/i18n';
import type { JSX, ReactNode } from 'react';

import { fontsInUse, scriptOf } from '../fonts/faces.ts';
import { cssVariables, fontSettings } from '../render/css-variables.ts';
import { FontFaces, ThemeStyles } from '../render/store-page.tsx';
import type { Playground } from './playground.tsx';

export function PlaygroundDocument({
  playground,
  children,
}: {
  readonly playground: Playground;
  readonly children: ReactNode;
}): JSX.Element {
  const schema = playground.theme.manifest.settings;
  const script = scriptOf(playground.locale);
  return (
    <html
      lang={playground.locale}
      dir={textDirection(playground.locale)}
      style={cssVariables(schema, playground.settings, script)}
    >
      <body>
        <FontFaces
          fonts={fontsInUse(fontSettings(schema, playground.settings), script)}
          script={script}
        />
        <ThemeStyles theme={playground.theme} />
        {children}
      </body>
    </html>
  );
}
