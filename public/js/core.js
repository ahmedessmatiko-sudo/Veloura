/* VELOURA core — shared front-end utilities (zero dependencies).
   One icon family (24px grid, 1.5 stroke, currentColor), accessible modals,
   auth-aware API, live SSE, toasts. Keeps the cream/orange design system. */
window.V = (() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }));
  const money = (n) => '$' + new Intl.NumberFormat('en-US').format(Math.round(Number(n) || 0));
  const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  const fmtSlot = (iso) => iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  const timeAgo = (iso) => {
    if (!iso) return '—';
    const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return s + 's ago';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24); if (d < 30) return d + 'd ago';
    return fmtDate(iso);
  };
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* ---- icons: one family, one size, one stroke ---- */
  const PATHS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    inbox: '<path d="M21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5"/><path d="M5.5 5h13L21 13H3z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
    file: '<path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.5a3.5 3.5 0 0 1 0 6.5"/><path d="M17.5 14.5c2 .8 3.5 2.8 3.5 5.5"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    video: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="M15 10l6-3v10l-6-3"/>',
    brief: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    message: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.8-.8L3 21l1.9-5.2A8.4 8.4 0 1 1 21 11.5z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>',
    receipt: '<path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21z"/><path d="M9 8h6M9 12h6"/>',
    chart: '<path d="M5 20v-6M10 20V8M15 20v-9M20 20V5"/><path d="M3 20h18"/>',
    download: '<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3 4v4.5h4.5"/><path d="M12 8v4l3 2"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    bell: '<path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M10 19a2 2 0 0 0 4 0"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    printer: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="8" rx="1.5"/><path d="M7 14h10v7H7z"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v4h-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    arrowRight: '<path d="M4 12h16"/><path d="M14 6l6 6-6 6"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M7 15h4"/>',
    signal: '<path d="M5 12a10 10 0 0 1 14 0"/><path d="M8.5 15.5a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    alert: '<path d="M12 3l10 17H2z"/><path d="M12 10v4M12 17.5v.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2"/><path d="M16 7l3 3"/>',
    logout: '<path d="M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
    send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    chevronRight: '<path d="M9 6l6 6-6 6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    gauge: '<path d="M12 14l4-4"/><path d="M4 18a9 9 0 1 1 16 0"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
    home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/>',
    arrowLeft: '<path d="M20 12H4"/><path d="M10 6l-6 6 6 6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
  };
  const icon = (name, size = 18) => `<svg class="ic-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name] || PATHS.grid}</svg>`;
  function hydrateIcons(root = document) {
    $$('[data-icon]', root).forEach((el) => { el.innerHTML = icon(el.dataset.icon, +(el.dataset.size || 18)); el.removeAttribute('data-icon'); });
  }

  /* ---- theme: light / dark, persisted, respects system preference ---- */
  const THEME_KEY = 'veloura:theme';
  function applyTheme(mode) {
    document.documentElement.dataset.theme = mode;
    $$('[data-theme-toggle]').forEach((b) => {
      b.innerHTML = `<span class="ic">${icon(mode === 'dark' ? 'sun' : 'moon', 18)}</span>`;
      b.setAttribute('aria-label', mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      b.setAttribute('aria-pressed', String(mode === 'dark'));
      b.title = b.getAttribute('aria-label');
    });
  }
  function theme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
  function toggleTheme() {
    const next = theme() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
    applyTheme(next);
    return next;
  }
  function initTheme() {
    let stored = null;
    try { stored = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
    const mode = stored === 'dark' || stored === 'light' ? stored : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(mode);
    $$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', toggleTheme));
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', (e) => {
      let s = null; try { s = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
      if (!s) applyTheme(e.matches ? 'dark' : 'light');
    });
  }

  /* ---- stacked toasts ---- */
  let toastWrap = null;
  function toast(msg, kind = 'info', ms = 3600) {
    if (!toastWrap) { toastWrap = document.createElement('div'); toastWrap.className = 'v-toasts'; toastWrap.setAttribute('aria-live', 'polite'); document.body.appendChild(toastWrap); }
    const el = document.createElement('div');
    el.className = 'v-toast v-toast-' + kind;
    el.innerHTML = `<span class="ic">${icon(kind === 'bad' ? 'alert' : kind === 'ok' ? 'check' : 'bell', 16)}</span><span>${esc(msg)}</span>`;
    toastWrap.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 350); }, ms);
  }

  /* ---- auth-aware API factory ---- */
  function createApi({ tokenKey, onUnauthorized }) {
    const getToken = () => sessionStorage.getItem(tokenKey) || null;
    const setToken = (t) => t ? sessionStorage.setItem(tokenKey, t) : sessionStorage.removeItem(tokenKey);
    async function api(path, opts = {}) {
      const token = getToken();
      const res = await fetch(path, {
        ...opts,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) }
      });
      if (res.status === 401 && token && onUnauthorized) { onUnauthorized(); throw new Error('Session expired — sign in again.'); }
      return res;
    }
    async function json(path, opts = {}) {
      const res = await api(path, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(data.error || ('Request failed (' + res.status + ')')); e.status = res.status; e.fields = data.fields; throw e; }
      return data;
    }
    async function download(path, filename) {
      const res = await api(path);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    return { api, json, download, getToken, setToken };
  }

  /* ---- live SSE connection ---- */
  function live(getToken, handlers = {}) {
    let es = null, closed = false;
    function connect() {
      const token = getToken();
      if (!token || closed) return;
      es = new EventSource('/api/events?token=' + encodeURIComponent(token));
      es.addEventListener('hello', () => handlers.onopen?.());
      for (const [evt, fn] of Object.entries(handlers)) {
        if (evt === 'onopen' || evt === 'onerror') continue;
        es.addEventListener(evt, (e) => { try { fn(JSON.parse(e.data)); } catch { fn(e.data); } });
      }
      es.onerror = () => { handlers.onerror?.(); };
    }
    connect();
    return { close() { closed = true; es?.close(); }, reconnect() { es?.close(); connect(); } };
  }

  /* ---- modals: focus moves in, Tab is trapped, Escape closes, focus returns ---- */
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const openers = new WeakMap();
  function focusables(el) { return $$(FOCUSABLE, el).filter((n) => n.offsetParent !== null || n === document.activeElement); }
  function openModal(el) {
    if (!el) return;
    openers.set(el, document.activeElement);
    el.classList.add('open');
    el.style.display = '';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    document.body.classList.add('v-modal-open');
    const first = focusables(el)[0];
    if (first) first.focus();
  }
  function closeModal(el) {
    if (!el) return;
    el.classList.remove('open');
    if (!el.hasAttribute('data-keep-display')) el.style.display = 'none';
    el.removeAttribute('aria-modal');
    if (!$$('.modal-veil.open, .v-overlay.open').length) document.body.classList.remove('v-modal-open');
    const opener = openers.get(el);
    if (opener && document.contains(opener)) opener.focus();
  }
  function bindModalDismiss(el) { if (el) el.addEventListener('click', (e) => { if (e.target === el) closeModal(el); }); }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $$('.modal-veil.open, .v-overlay.open').forEach((m) => closeModal(m));
    if (e.key === 'Tab') {
      const open = $$('.modal-veil.open, .v-overlay.open').pop();
      if (!open) return;
      const list = focusables(open);
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
      else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
      else if (!open.contains(document.activeElement)) { first.focus(); e.preventDefault(); }
    }
  });
  // The apps toggle modal visibility directly; mirror that into focus management.
  const watched = new WeakSet();
  function watchModals() {
    $$('.modal-veil, .v-overlay').forEach((el) => {
      if (watched.has(el)) return;
      watched.add(el);
      new MutationObserver(() => {
        const shown = getComputedStyle(el).display !== 'none';
        if (shown && !el.classList.contains('open')) {
          openers.set(el, document.activeElement);
          el.classList.add('open');
          el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
          const first = focusables(el)[0];
          if (first && !el.contains(document.activeElement)) first.focus();
        } else if (!shown && el.classList.contains('open')) {
          el.classList.remove('open');
          el.removeAttribute('aria-modal');
          const opener = openers.get(el);
          if (opener && document.contains(opener) && !$$('.modal-veil.open, .v-overlay.open').length) opener.focus();
        }
      }).observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
    });
  }

  /* ---- confirm dialog ---- */
  let confirmEl = null;
  function confirm(message, { title = 'Are you sure?', okLabel = 'Confirm', danger = true } = {}) {
    return new Promise((resolve) => {
      if (!confirmEl) {
        confirmEl = document.createElement('div');
        confirmEl.className = 'v-overlay';
        confirmEl.innerHTML = `<div class="v-confirm"><h3 class="v-confirm-title"></h3><p class="v-confirm-msg"></p><div class="v-confirm-actions"><button class="btn btn-outline btn-sm" data-no>Cancel</button><button class="btn btn-sm" data-yes></button></div></div>`;
        document.body.appendChild(confirmEl);
        bindModalDismiss(confirmEl);
      }
      $('.v-confirm-title', confirmEl).textContent = title;
      $('.v-confirm-msg', confirmEl).textContent = message;
      const yes = $('[data-yes]', confirmEl), no = $('[data-no]', confirmEl);
      yes.textContent = okLabel; yes.className = 'btn btn-sm ' + (danger ? 'btn-orange' : 'btn-ink');
      openModal(confirmEl);
      const done = (val) => { closeModal(confirmEl); yes.onclick = no.onclick = null; resolve(val); };
      yes.onclick = () => done(true); no.onclick = () => done(false);
    });
  }

  /* ---- keyboard shortcuts ---- */
  function shortcuts(map) {
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) {
        if (e.key !== 'Escape') return;
      }
      const combo = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + e.key.toLowerCase();
      const fn = map[combo] || map[e.key.toLowerCase()];
      if (fn) { e.preventDefault(); fn(e); }
    });
  }

  /* ---- render helpers ---- */
  const pill = (status) => `<span class="v-pill v-pill-${esc(String(status || '').toLowerCase())}">${esc(status || '—')}</span>`;
  const liveDot = (on = true) => `<span class="v-live${on ? '' : ' off'}"><i></i>${on ? 'Live' : 'Offline'}</span>`;
  const skeleton = (rows = 4, cols = 4) => Array.from({ length: rows }, () => `<tr class="v-skel-row">${Array.from({ length: cols }, () => '<td><span class="v-skel"></span></td>').join('')}</tr>`).join('');
  const empty = (msg, iconName = 'inbox') => `<div class="v-empty"><span class="ic v-empty-ic">${icon(iconName, 24)}</span><p>${esc(msg)}</p></div>`;
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast('Copied to clipboard', 'ok'); } catch { toast('Copy failed', 'bad'); } };
  const progressBar = (pct, label = '') => `<div class="v-progress"><div class="v-progress-fill" style="width:${Math.max(0, Math.min(100, pct))}%"></div>${label ? `<span class="v-progress-label">${esc(label)}</span>` : ''}</div>`;
  const kbd = (text) => `<span class="kbd">${esc(text)}</span>`;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { hydrateIcons(); watchModals(); initTheme(); });
  else { hydrateIcons(); watchModals(); initTheme(); }

  return { $, $$, esc, money, fmtDate, fmtSlot, timeAgo, debounce, toast, createApi, live, openModal, closeModal, bindModalDismiss, confirm, shortcuts, pill, liveDot, skeleton, empty, copy, progressBar, icon, hydrateIcons, watchModals, kbd, theme, toggleTheme, initTheme };
})();
