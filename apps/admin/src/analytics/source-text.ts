// Where visitors came from, as merchants read it.
const NAMES: ReadonlyMap<string, string> = new Map([
  ['google', 'Google'],
  ['bing', 'Bing'],
  ['duckduckgo', 'DuckDuckGo'],
  ['yahoo', 'Yahoo'],
  ['yandex', 'Yandex'],
  ['ecosia', 'Ecosia'],
  ['torob', 'Torob'],
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['x', 'X'],
  ['tiktok', 'TikTok'],
  ['pinterest', 'Pinterest'],
  ['youtube', 'YouTube'],
  ['linkedin', 'LinkedIn'],
  ['telegram', 'Telegram'],
]);

/** A site by its name, any other source as its address or its campaign says it. */
export function sourceText(source: string, direct: string): string {
  return source === 'direct' ? direct : (NAMES.get(source) ?? source);
}
