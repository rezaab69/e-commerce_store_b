import { css, defineSection, editable, editableAttributes, RichText, s } from '@sb/theme-sdk';

import { OnRequestFrame } from '../client/on-request-frame.tsx';
import { onRequestStyles } from '../components/on-request.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** How far the map reaches around the place, in degrees. */
const REACH = 0.006;

/** Where the shop is: its address, opening hours, and a map of OpenStreetMap on request. */
export const map = defineSection({
  type: 'map',
  name: 'sections.map.name',
  category: 'contact',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'sections.map.settings.text', maxLength: 1_000 }),
    latitude: s.number({
      label: 'sections.map.settings.latitude',
      info: 'sections.map.settings.placeInfo',
      min: -85,
      max: 85,
    }),
    longitude: s.number({ label: 'sections.map.settings.longitude', min: -180, max: 180 }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.map.name',
      settings: { heading: 'placeholders.visitHeading', text: 'placeholders.visitText' },
    },
  ],
  Component: ({ settings }) => {
    const { latitude, longitude, heading, text } = settings;
    if (heading === null && text === null && (latitude === null || longitude === null)) return null;
    const place = latitude === null || longitude === null ? null : { latitude, longitude };
    const query = (at: { latitude: number; longitude: number }) =>
      new URLSearchParams({
        bbox: [
          at.longitude - REACH,
          at.latitude - REACH / 2,
          at.longitude + REACH,
          at.latitude + REACH / 2,
        ].join(','),
        layer: 'mapnik',
        marker: `${String(at.latitude)},${String(at.longitude)}`,
      }).toString();
    return (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width map" data-map={place === null ? undefined : ''}>
          <div>
            {heading === null ? null : <h2 {...editable('heading')}>{heading}</h2>}
            <RichText html={text} className="rte" setting="text" />
            {place === null ? null : (
              <p>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${String(place.latitude)}&mlon=${String(place.longitude)}#map=17/${String(place.latitude)}/${String(place.longitude)}`}
                >
                  {t('map.open')}
                </a>
              </p>
            )}
          </div>
          {place === null ? null : (
            <OnRequestFrame
              src={`https://www.openstreetmap.org/export/embed.html?${query(place)}`}
              title={t('map.title')}
              button={t('map.show')}
              note={t('map.note', { host: 'openstreetmap.org' })}
              poster={null}
            />
          )}
        </div>
      </section>
    );
  },
  styles: css`
    ${onRequestStyles}
    .map {
      display: grid;
      gap: 2rem;
      align-items: center;
    }
    @media (min-width: 48em) {
      .map[data-map] {
        grid-template-columns: 1fr 1.5fr;
      }
    }
  `,
});
