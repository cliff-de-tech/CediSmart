/* The public landing page has no analytics, account access or transaction writes.
 * All amounts and financial interactions on it are local, illustrative data.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fmt = (value) => '₵ ' + value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let storedTheme;
  try { storedTheme = localStorage.getItem('cedismart-landing-theme'); } catch {}
  function displayTheme(theme) {
    root.dataset.theme = theme;
    const dark = theme === 'dark';
    $('theme-toggle')?.setAttribute('aria-pressed', String(dark));
    document.querySelector('.theme-toggle')?.setAttribute('aria-label', dark ? 'Switch to light appearance' : 'Switch to dark appearance');
    document.querySelector('.theme-toggle')?.setAttribute('aria-pressed', String(dark));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a1d15' : '#f6f6ed');
  }
  displayTheme(storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : themeMedia.matches ? 'dark' : 'light');
  document.querySelector('.theme-toggle')?.addEventListener('click', () => {
    storedTheme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    displayTheme(storedTheme);
    try { localStorage.setItem('cedismart-landing-theme', storedTheme); } catch {}
  });
  themeMedia.addEventListener?.('change', (event) => { if (!storedTheme) displayTheme(event.matches ? 'dark' : 'light'); });
  const nav = document.querySelector('.nav-toggle'), links = $('site-links');
  const setMenu = (open) => {
    links.classList.toggle('is-open', open);
    nav.setAttribute('aria-expanded', String(open));
  };
  nav.addEventListener('click', () => setMenu(nav.getAttribute('aria-expanded') !== 'true'));
  links.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.getAttribute('aria-expanded') === 'true') { setMenu(false); nav.focus(); } });

  const paymentButton = $('demo-payment'), sync = document.querySelector('.sync-stage');
  let recorded = false, paymentControlled = false;
  function setPayment(next, explicit = false) {
    if (recorded === next && !explicit) return;
    recorded = next;
    sync.classList.toggle('is-recorded', next);
    const chapter=sync.closest('[data-scene]');if(chapter)chapter.dataset.recorded=String(next);
    $('sync-demo-status').textContent = next ? 'Expense recorded' : 'Ready to record';
    $('sync-balance').setAttribute('aria-live', explicit ? 'polite' : 'off');
    $('sync-balance').textContent = fmt(next ? 8330 : 8450);
    $('sync-explanation').textContent = next ? '₵120.00 recorded once. The sample tracked balance is now ₵8,330.00. Review the category anytime.' : 'The example starts at ₵8,450.00. Select Play to see the recorded expense.';
    paymentButton.setAttribute('aria-pressed', String(next));
    paymentButton.innerHTML = next ? 'Reset the example <span aria-hidden="true">↺</span>' : 'Play the transaction example <span aria-hidden="true">→</span>';
  }
  paymentButton.addEventListener('click', () => { paymentControlled = true; setPayment(!recorded, true); });

  // Scroll position is a reversible input. No scroll hijacking, pinning, or
  // forced loading animation; reduced-motion uses stable fully visible scenes.
  const scenes = [...document.querySelectorAll('[data-scene]')];
  const amounts = [2400, 900, 350, 4500, 300];
  const cinemaProgress = new Map();
  const totals = amounts.reduce((acc,value,i)=>[...acc, value + (acc[i-1] || 0)], []);
  let raf = 0, previousWalletCount = -1;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  function updateScroll() {
    raf = 0;
    const h = window.innerHeight;
    const reduced = media.matches;
    for (const scene of scenes) {
      const b = scene.getBoundingClientRect();
      const progress = reduced ? 1 : clamp((h * .84 - b.top) / Math.max(1, b.height*.68 + h*.20));
      const travel = reduced ? 0 : Math.round((progress - .5)*50);
      scene.style.setProperty('--p', progress.toFixed(3));
      scene.style.setProperty('--travel', String(travel));
      scene.style.setProperty('--tilt', String((progress-.5)*6));
      if (!cinemaProgress.has(scene.dataset.scene)) applyDemoProgress(scene.dataset.scene, progress, reduced);
    }
  }
  function applyDemoProgress(kind, progress, reduced = false) {
    if (kind === 'wallets') {
      const count = reduced ? 5 : Math.min(5, Math.max(0, Math.floor(progress * 5 + .0001)));
      if (count !== previousWalletCount) { previousWalletCount = count; $('wallet-total').textContent = fmt(totals[count-1] || 0); if($('wallet-total-visual')) $('wallet-total-visual').textContent = fmt(totals[count-1] || 0); }
    }
    if (kind === 'sync' && !paymentControlled && !reduced) setPayment(progress > .79);
    if (kind === 'offline' && !offlineControlled && !reduced) setOffline(progress > .62);
    if (kind === 'privacy' && !privacyControlled && !reduced) setPrivacy(progress > .57);
  }
  document.addEventListener('cedismart:cinema-progress', event => {
    const {kind, progress} = event.detail;
    cinemaProgress.set(kind, progress);
    applyDemoProgress(kind, progress);
  });
  function schedule() { if (!raf) raf = requestAnimationFrame(updateScroll); }
  window.addEventListener('scroll', schedule, { passive:true });
  window.addEventListener('resize', schedule, { passive:true });
  media.addEventListener?.('change', schedule);
  schedule();

  const audio = $('voice-player'), status = $('voice-status');
  const voices = ['akosua','kwame','esi'];
  let currentVoice = null;
  const voiceButtons = [...document.querySelectorAll('[data-voice]')];
  function voiceState(name, playing, message) {
    for (const button of voiceButtons) {
      const active = playing && button.dataset.voice === name;
      button.setAttribute('aria-pressed', String(active));
      button.closest('.mascot-card').classList.toggle('is-speaking', active);
      const n = button.dataset.voice;
      button.innerHTML = '<span class="voice-icon" aria-hidden="true">' + (active ? 'Ⅱ' : '▶') + '</span> ' + (active ? 'Pause' : 'Hear ' + n[0].toUpperCase() + n.slice(1));
    }
    status.textContent = message || '';
    if(typeof CustomEvent==='function')document.dispatchEvent?.(new CustomEvent('cedismart:voice-state',{detail:{name,playing}}));
  }
  voiceButtons.forEach(button => button.addEventListener('click', async () => {
    const name = button.dataset.voice;
    if (!voices.includes(name)) return;
    if (currentVoice === name && !audio.paused) { audio.pause(); return; }
    if (currentVoice !== name) {
      audio.pause();
      currentVoice = name;
      audio.src = 'assets/landing/' + name + '-intro.mp3';
    }
    try { await audio.play(); if (currentVoice === name && !audio.paused) voiceState(name,true,'Playing '+name+' introduction.'); }
    catch { if (currentVoice === name) voiceState(name,false,'The audio preview could not play. Try again.'); }
  }));
  audio.addEventListener('pause', () => voiceState(currentVoice,false,'Voice preview paused.'));
  audio.addEventListener('ended', () => voiceState(currentVoice,false,'Voice preview finished.'));
  audio.addEventListener('error', () => voiceState(currentVoice,false,'Audio preview unavailable.'));
  const conversation = {
    en: ['How much did I spend on groceries?', 'Your recorded grocery expenses total ₵120.00 in this example.'],
    twi: ['Mede sika sɛn na atɔ nnuane?', 'Woakyerɛw ₵120.00 wɔ nnuane ho wɔ nhwɛso yi mu.'],
    pidgin: ['How much I spend for groceries?', 'For this example, you record ₵120.00 for groceries.']
  };
  document.querySelectorAll('[data-language]').forEach(button => button.addEventListener('click', () => {
    const language = button.dataset.language;
    if (!conversation[language]) return;
    document.querySelectorAll('[data-language]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    [$('sample-question').textContent,$('sample-answer').textContent] = conversation[language];
    $('sample-question').lang = language === 'twi' ? 'ak' : 'en';
    $('sample-answer').lang = language === 'twi' ? 'ak' : 'en';
  }));

  document.querySelectorAll('[data-budget]').forEach(button => button.addEventListener('click', () => {
    const spent = Number(button.dataset.spent), limit = Number(button.dataset.limit);
    if (!Number.isFinite(spent) || !Number.isFinite(limit) || limit <= 0) return;
    $('budget-category').textContent = button.dataset.budget + ' budget';
    const percentage=Math.min(100, spent / limit * 100);
    $('budget-fill').style.width = percentage + '%';
    document.querySelector('.budget-ring')?.style.setProperty('--budget-value',String(percentage));
    if($('budget-used'))$('budget-used').textContent=Math.round(percentage)+'% used';
    document.querySelectorAll('[data-budget]').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));});
    $('budget-remaining').textContent = fmt(Math.max(0, limit-spent)) + ' remaining';
  }));
  const offline = $('offline-toggle');
  let offlineControlled = false;
  function setOffline(connected) {
    offline.setAttribute('aria-pressed', String(connected));
    offline.textContent = connected ? 'Reset offline example' : 'Simulate reconnect';
    $('network-dot').classList.toggle('online', connected);
    $('network-label').textContent = connected ? 'Online again' : "You're offline";
    $('offline-symbol').textContent = connected ? '✓' : '↻';
    $('offline-label').textContent = connected ? 'Expense synced' : 'Waiting for internet';
    $('offline-detail').textContent = connected ? 'Synced once · no duplicate entry' : 'Queued · no duplicate entry';
  }
  offline.addEventListener('click', () => {offlineControlled = true; setOffline(offline.getAttribute('aria-pressed') !== 'true');});
  const privacy = $('privacy-toggle');
  let privacyControlled = false;
  function setPrivacy(masked) {
    privacy.setAttribute('aria-pressed', String(masked));
    privacy.closest('.privacy-stage').classList.toggle('is-masked',masked);
    $('privacy-value').textContent = masked ? '₵ ••••' : fmt(8330);
    privacy.textContent = masked ? 'Show amounts' : 'Hide amounts';
  }
  privacy.addEventListener('click', () => {privacyControlled = true; setPrivacy(privacy.getAttribute('aria-pressed') !== 'true');});
  document.querySelectorAll('[data-cycle]').forEach(button => button.addEventListener('click', () => {
    const yearly = button.dataset.cycle === 'yearly';
    document.querySelectorAll('[data-cycle]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    document.querySelector('[data-plan-price="pro"]').textContent = yearly ? '₵120' : '₵15';
    document.querySelector('[data-plan-price="business"]').textContent = yearly ? '₵399' : '₵49';
    document.querySelectorAll('[data-period]').forEach(s=>s.textContent = yearly ? ' / year' : ' / month');
  }));
  $('current-year').textContent = String(new Date().getFullYear());
})();
