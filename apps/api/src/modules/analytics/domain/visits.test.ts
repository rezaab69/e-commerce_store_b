import { describe, expect, it } from 'vitest';

import { deviceOf, isBot, sourceOf } from './visits.ts';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';

describe('who is no visitor (P6.4.1)', () => {
  it.each([
    ['Google', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
    ['a link preview', 'facebookexternalhit/1.1'],
    ['a chat', 'Mozilla/5.0 TelegramBot (like TwitterBot)'],
    ['a browser without a window', CHROME.replace('Chrome/', 'HeadlessChrome/')],
    ['a program', 'curl/8.9.1'],
    ['nobody at all', ''],
  ])('%s', (_who, userAgent) => {
    expect(isBot(userAgent)).toBe(true);
  });

  it.each([CHROME, IPHONE, ANDROID, IPAD])('%s is one', (userAgent) => {
    expect(isBot(userAgent)).toBe(false);
  });
});

describe('the device of a visitor', () => {
  it.each([
    [CHROME, 'desktop'],
    [IPHONE, 'mobile'],
    [ANDROID, 'mobile'],
    [ANDROID_TABLET, 'tablet'],
    [IPAD, 'tablet'],
  ])('%s: %s', (userAgent, device) => {
    expect(deviceOf(userAgent)).toBe(device);
  });
});

describe('where a visit came from (MKT-001)', () => {
  const HOST = 'www.lamps.example';

  it.each([
    ['https://www.google.co.uk/', 'google', 'organic'],
    ['https://www.google.com/search', 'google', 'organic'],
    ['https://duckduckgo.com/', 'duckduckgo', 'organic'],
    ['https://l.instagram.com/?u=x', 'instagram', 'social'],
    ['https://t.co/abc', 'x', 'social'],
    ['https://web.telegram.org/', 'telegram', 'social'],
    ['https://blog.example.org/lamps', 'blog.example.org', 'referral'],
    ['https://notgoogle.example/', 'notgoogle.example', 'referral'],
    ['https://lamps.example/products/a', 'direct', null],
    ['android-app://com.example', 'direct', null],
    ['nonsense', 'direct', null],
    ['', 'direct', null],
  ])('%s is %s', (referrer, source, medium) => {
    expect(sourceOf({ referrer }, HOST)).toEqual({ source, medium, campaign: null });
  });

  it('is what the campaign says before anything else, then the ad that was clicked', () => {
    const referrer = 'https://www.google.com/';
    expect(
      sourceOf(
        { referrer, campaign: { source: 'Newsletter', medium: 'Email', campaign: 'Spring' } },
        HOST,
      ),
    ).toEqual({ source: 'newsletter', medium: 'email', campaign: 'spring' });
    expect(sourceOf({ referrer, campaign: { clickFrom: 'google' } }, HOST)).toEqual({
      source: 'google',
      medium: 'paid',
      campaign: null,
    });
    expect(sourceOf({ campaign: { source: '', campaign: 'spring' } }, HOST)).toEqual({
      source: 'direct',
      medium: null,
      campaign: 'spring',
    });
  });
});
