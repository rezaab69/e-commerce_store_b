import { expect, it } from 'vitest';

import { announcementText } from './announcements.ts';

const en = { title: 'Maintenance', body: 'On Friday.' };
const fa = { title: 'نگهداری', body: 'جمعه.' };

it('is read in one’s own language where it was written in it, and in English otherwise', () => {
  expect(announcementText({ en, fa }, 'fa-IR')).toEqual({ locale: 'fa', ...fa });
  expect(announcementText({ en, fa: null }, 'fa')).toEqual({ locale: 'en', ...en });
  expect(announcementText({ en, fa }, 'de')).toEqual({ locale: 'en', ...en });
  expect(announcementText({ en, fa }, undefined)).toEqual({ locale: 'en', ...en });
});
