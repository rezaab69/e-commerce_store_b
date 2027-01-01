/* global document, localStorage, location, matchMedia */
// Before the first paint and before the app has arrived: the appearance and the reading direction this
// browser was told (src/shell/appearance.ts, src/i18n/locales.ts), and whether the page to come has the
// shell around it (src/shell/shell-skeleton.tsx), so that index.html can draw its outline at once. A
// file of its own, as the content security policy allows no script within the page.
(function () {
  var root = document.documentElement;
  function kept(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  var appearance = kept('sb.admin.appearance');
  var isDark =
    appearance === 'dark' ||
    (appearance === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = isDark ? 'dark' : 'light';

  var locale = kept('sb.admin.locale');
  if (locale === 'fa') {
    root.lang = 'fa';
    root.dir = 'rtl';
  }

  var path = location.pathname;
  var isStore = /^\/stores\/(?!new(?:\/|$))[^/]+(?!\/editor\/)(?:\/|$)/.test(path);
  if (isStore || (path === '/' && kept('sb.admin.lastStore') !== null)) root.dataset.boot = 'shell';
})();
