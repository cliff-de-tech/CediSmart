/* Theme applies before CSS loads, respects live OS changes, and stays local. */
(() => {
  'use strict';
  const key = 'cedismart-landing-theme';
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const valid = value => ['light', 'dark', 'system'].includes(value);
  let preference = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (valid(saved)) preference = saved;
  } catch {}
  function apply() {
    const dark = preference === 'dark' || (preference === 'system' && media.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themePreference = preference;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b2017' : '#faf8f4');
    const select = document.getElementById('landing-theme');
    if (select) select.value = preference;
  }
  apply();
  const onSystemChange = () => { if (preference === 'system') apply(); };
  if (media.addEventListener) media.addEventListener('change', onSystemChange);
  else media.addListener?.(onSystemChange);
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('landing-theme');
    apply();
    select?.addEventListener('change', () => {
      if (!valid(select.value)) return;
      preference = select.value;
      try { localStorage.setItem(key, preference); } catch {}
      apply();
    });
  });
})();
