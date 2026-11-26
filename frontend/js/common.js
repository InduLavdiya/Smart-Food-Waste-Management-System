/* Shared helpers: API client, auth, layout, UI utilities. No inline scripts (CSP-friendly). */
(function () {
  const SFW = (window.SFW = {});
  // Same-origin when served by Express (port 5000). If the static files are opened from another dev server, call the API on :5000.
  // Same-origin by default (Express serves the frontend, on whatever PORT it uses). Only when the pages come from a
  // typical separate static dev server (VS Code Live Server 5500, etc.) or file:// do we call the API on localhost:5000.
  const DEV_STATIC_PORTS = ['5500', '5501', '5173', '8000', '8080', '3000'];
  SFW.API_BASE = window.SFW_API_BASE !== undefined ? window.SFW_API_BASE
    : (location.protocol === 'file:' || DEV_STATIC_PORTS.includes(location.port) ? 'http://localhost:5000' : '');
  const ROOT = (() => { const p = location.pathname; return /\/(donor|receiver|admin)\//.test(p) ? '../' : ''; })();
  SFW.root = ROOT;

  /* ---------- storage ---------- */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  SFW.token = () => store.get('sfw_token');
  SFW.user = () => { try { return JSON.parse(store.get('sfw_user') || 'null'); } catch { return null; } };
  SFW.setSession = (token, user) => { store.set('sfw_token', token); store.set('sfw_user', JSON.stringify(user)); };
  SFW.logout = () => { store.del('sfw_token'); store.del('sfw_user'); location.href = ROOT + 'login.html'; };
  SFW.homeFor = (role) => ROOT + ({ donor: 'donor/dashboard.html', receiver: 'receiver/dashboard.html', admin: 'admin/dashboard.html' }[role] || 'login.html');

  /* ---------- html helpers ---------- */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  SFW.esc = esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  SFW.$ = $; SFW.$$ = $$;
  SFW.fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  SFW.fmtKg = (n) => (n === undefined || n === null ? '—' : `${Math.round(n * 10) / 10} kg`);
  SFW.timeLeft = (deadline) => {
    const ms = new Date(deadline) - Date.now();
    if (ms <= 0) return 'expired';
    const m = Math.floor(ms / 60000); if (m < 60) return `${m} min left`;
    const h = Math.floor(m / 60); return h < 24 ? `${h} h ${m % 60} min left` : `${Math.floor(h / 24)} d ${h % 24} h left`;
  };
  SFW.toLocalInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  SFW.imgUrl = (u) => (u && u.startsWith('/') ? SFW.API_BASE + u : u);

  const STATUS_CLS = { Available: 'info', Requested: 'warn', Accepted: 'ok', 'Picked Up': 'ok', Completed: 'ok', Rejected: 'bad', Cancelled: 'gray', Expired: 'bad', Pending: 'warn', verified: 'ok', pending: 'warn', rejected: 'bad', active: 'ok', suspended: 'bad' };
  SFW.badge = (s, label) => `<span class="badge ${STATUS_CLS[s] || ''}">${esc(label || s)}</span>`;
  const LVL = { Low: 'ok', Medium: 'warn', High: 'bad', Unknown: 'gray' };
  SFW.riskBadge = (l) => (l ? `<span class="badge ${LVL[l] || 'gray'}">Risk: ${esc(l)}</span>` : '');
  SFW.priorityBadge = (p) => {
    if (!p || !p.level) return '';
    const cls = { High: 'bad', Medium: 'warn', Low: 'ok', Expired: 'bad', 'Safety Hold': 'warn', Closed: 'gray' }[p.level] || '';
    return (p.urgent ? '<span class="badge urgent">URGENT</span> ' : '') + `<span class="badge ${cls}">Priority: ${esc(p.level)}</span>`;
  };

  /* ---------- API ---------- */
  SFW.api = async function (path, { method = 'GET', body, form } = {}) {
    const headers = {}; let payload;
    if (SFW.token()) headers.Authorization = 'Bearer ' + SFW.token();
    if (form) payload = form; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    let res;
    try { res = await fetch(SFW.API_BASE + '/api' + path, { method, headers, body: payload }); }
    catch { throw new Error('Cannot reach the server. Is the backend running?'); }
    let data = null; try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      if (res.status === 401 && SFW.token()) { SFW.toast('Session expired. Please log in again.', 'bad'); setTimeout(SFW.logout, 900); }
      const err = new Error(data?.error?.message || `Request failed (${res.status})`); err.status = res.status; err.details = data?.error?.details; throw err;
    }
    return data;
  };

  /* ---------- UI feedback ---------- */
  SFW.toast = (msg, type = '') => {
    let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; box.appendChild(t); setTimeout(() => t.remove(), 4500);
  };
  SFW.loading = (el) => { el.innerHTML = '<div class="spinner" role="progressbar" aria-label="Loading"></div>'; };
  SFW.empty = (el, msg, icon = '🍃') => { el.innerHTML = `<div class="empty"><div class="big">${icon}</div><p>${esc(msg)}</p></div>`; };
  SFW.error = (el, e) => { el.innerHTML = `<div class="banner bad">⚠️ ${esc(e.message || e)}</div>`; };
  SFW.modal = (html) => new Promise((resolve) => {
    const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`; document.body.appendChild(bg);
    const close = (v) => { bg.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); }; document.addEventListener('keydown', onKey);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(null); });
    SFW.$('[data-close]', bg)?.addEventListener('click', () => close(null));
    bg.close = close; const first = bg.querySelector('input,textarea,select,button'); first && first.focus(); bg._resolve = close; window.__modal = bg;
  });
  SFW.confirm = async (msg, { okText = 'Confirm', danger = false } = {}) => {
    const p = SFW.modal(`<h3>Please confirm</h3><p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="m-ok">${esc(okText)}</button></div>`);
    const bg = window.__modal; $('#m-ok', bg).onclick = () => bg.close(true); return (await p) === true;
  };
  /** Prompt with a text area; resolves with the text (or null on cancel). */
  SFW.promptText = async (title, { label = 'Note', required = false, okText = 'Submit', placeholder = '' } = {}) => {
    const p = SFW.modal(`<h3>${esc(title)}</h3><div class="field"><label for="m-t">${esc(label)}${required ? ' *' : ''}</label><textarea id="m-t" maxlength="500" placeholder="${esc(placeholder)}"></textarea><div class="err" id="m-e"></div></div><div class="row" style="justify-content:flex-end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="m-ok">${esc(okText)}</button></div>`);
    const bg = window.__modal;
    $('#m-ok', bg).onclick = () => { const v = $('#m-t', bg).value.trim(); if (required && !v) { $('#m-e', bg).textContent = 'This field is required'; return; } bg.close(v); };
    return p;
  };
  /** Run an async action on a button with a spinner + error toast. */
  SFW.act = async (btn, fn, okMsg) => {
    const html = btn?.innerHTML; if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; }
    try { const r = await fn(); if (okMsg) SFW.toast(okMsg, 'ok'); return r; }
    catch (e) { SFW.toast(e.message, 'bad'); return undefined; }
    finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
  };
  SFW.fieldErrors = (form, err) => {
    $$('.err[data-for]', form).forEach((e) => (e.textContent = ''));
    (err.details || []).forEach((d) => { const e = form.querySelector(`.err[data-for="${d.field}"]`); if (e) e.textContent = d.message; });
  };
  SFW.qs = (k) => new URLSearchParams(location.search).get(k);
  SFW.debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* ---------- shared donation components ---------- */
  SFW.priorityPanel = (d) => {
    const r = d.risk || {}, p = d.priority || {}, c = p.context || {};
    if (!p.level) return '<div class="banner info">Risk and priority have not been calculated yet.</div>';
    const cls = p.urgent ? 'urgent' : (p.level === 'Safety Hold' ? 'safety' : '');
    const pct = r.probability != null ? Math.round(r.probability * 100) : null;
    return `<div class="pp">
      <div class="row">${SFW.priorityBadge(p)} ${SFW.riskBadge(r.level)} <span class="badge gray" title="Where the risk number came from">${r.source === 'ml-service' ? 'ML model' : r.source === 'fallback-heuristic' ? 'Fallback heuristic (ML offline)' : '—'}</span></div>
      <div class="reco ${cls} mt"><b>Recommended action</b><br>${esc(p.recommendedAction)}</div>
      ${p.actions && p.actions.length > 1 ? `<ul class="small">${p.actions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      <div class="kv">
        <div><b>${pct != null ? pct + '%' : '—'}</b><span>Predicted risk of going uncollected</span>${pct != null ? `<div class="meter mt" style="margin-top:.4rem;padding:0;border:0;background:#efe9ff"><i style="width:${pct}%"></i></div>` : ''}</div>
        <div><b>${c.hoursRemaining != null ? (c.hoursRemaining < 1 ? Math.max(0, Math.round(c.hoursRemaining * 60)) + ' min' : c.hoursRemaining.toFixed(1) + ' h') : '—'}</b><span>Time remaining (at last calculation)</span></div>
        <div><b>${c.suitableReceiverCount ?? '—'}</b><span>Suitable verified receivers</span></div>
        <div><b>${c.maxReceiverCapacityKg != null ? SFW.fmtKg(c.maxReceiverCapacityKg) : '—'}</b><span>Largest receiver capacity</span></div>
        <div><b>${c.nearestReceiverKm != null ? c.nearestReceiverKm + ' km' : '—'}${c.distanceEstimated ? '*' : ''}</b><span>Nearest suitable receiver</span></div>
        <div><b>${p.score ?? '—'}</b><span>Priority score</span></div>
      </div>
      <details class="why" ${p.urgent ? 'open' : ''}><summary>Why this recommendation?</summary><ul>${(p.reasons || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        ${(r.warnings || []).length ? `<p class="small muted">Notes: ${r.warnings.map(esc).join('; ')}</p>` : ''}</details>
      <p class="tiny faint mt">Prototype: the risk model was trained on 1,000 <b>synthetic</b> records and the priority thresholds are configurable demo rules. Neither is validated on real donations.${c.distanceEstimated ? ' *Distance is estimated from city centres when exact coordinates are unavailable.' : ''} Expiry and food-safety rules always override the ML prediction.</p>
      <p class="tiny faint">Last calculated ${SFW.fmtDate(p.computedAt)}</p></div>`;
  };

  SFW.stepper = (status) => {
    const flow = ['Available', 'Requested', 'Accepted', 'Picked Up', 'Completed'];
    if (['Rejected', 'Cancelled', 'Expired'].includes(status)) return `<div class="steps"><div class="step bad">${esc(status)}</div></div>`;
    const i = flow.indexOf(status);
    return `<div class="steps">${flow.map((s, k) => `<div class="step ${k < i ? 'done' : k === i ? 'now' : ''}">${s}</div>`).join('')}</div>`;
  };

  SFW.donationCard = (d, { href, actions = '', showMatch = false } = {}) => {
    const p = d.priority || {}; const img = d.images && d.images[0];
    const m = d.match;
    return `<article class="dcard ${p.urgent ? 'urgent' : ''}">
      <div class="thumb" ${img ? `style="background-image:url('${esc(SFW.imgUrl(img))}')"` : ''}>${img ? '' : '🍱'}</div>
      <div class="row between"><h3><a href="${href}">${esc(d.foodName)}</a></h3>${SFW.badge(d.status)}</div>
      <div class="row">${SFW.priorityBadge(p)} ${SFW.riskBadge(d.risk?.level)}</div>
      <div class="meta"><span>📦 ${SFW.fmtKg(d.remainingQuantityKg ?? d.quantityKg)}${d.remainingQuantityKg !== undefined && d.remainingQuantityKg !== d.quantityKg ? ` of ${SFW.fmtKg(d.quantityKg)}` : ''}</span><span>🏷️ ${esc(d.category)}</span><span>📍 ${esc(d.location?.city)}</span>
        <span>⏰ ${SFW.timeLeft(d.pickupDeadline)}</span><span>❄️ ${esc(d.storageCondition)}</span>${showMatch && m && m.distanceKm != null ? `<span>🧭 ~${m.distanceKm} km${m.distanceApprox ? ' (est.)' : ''}</span>` : ''}</div>
      ${showMatch && m && !m.ok ? `<div class="banner warn small" style="margin:0">Not suitable for your organization: ${m.reasons.map(esc).join('; ')}</div>` : ''}
      ${p.recommendedAction ? `<div class="reco ${p.urgent ? 'urgent' : ''} small">${esc(p.recommendedAction)}</div>` : ''}
      <div class="row">${actions}</div></article>`;
  };

  /* ---------- app shell ---------- */
  const NAV = {
    donor: [['dashboard', '🏠', 'Dashboard'], ['create', '➕', 'Create Donation'], ['donations', '🍱', 'My Donations'], ['requests', '📨', 'Pickup Requests'], ['profile', '👤', 'Profile']],
    receiver: [['dashboard', '🏠', 'Dashboard'], ['available', '🍲', 'Available Donations'], ['nearby', '🧭', 'Nearby Donations'], ['requests', '📨', 'My Requests'], ['history', '✅', 'Collection History'], ['profile', '👤', 'Profile']],
    admin: [['dashboard', '📊', 'Dashboard'], ['users', '👥', 'Manage Users'], ['verification', '🛡️', 'NGO Verification'], ['donations', '🍱', 'Manage Donations'], ['high-risk', '🚨', 'High-Risk Donations'], ['expired', '⌛', 'Expired Donations'], ['requests', '📨', 'Pickup Requests'], ['analytics', '📈', 'Analytics']],
  };
  SFW.initShell = async function (role, page, title) {
    const u = SFW.user();
    if (!SFW.token() || !u || u.role !== role) { if (SFW.token() && u) { location.href = SFW.homeFor(u.role); } else { location.href = ROOT + 'login.html'; } return null; }
    const nav = NAV[role].map(([k, ico, label]) => `<a href="${k}.html" data-nav="${k}" class="${k === page || (page === 'donation' && k === (role === 'donor' ? 'donations' : 'available')) ? 'active' : ''}"><span class="ico">${ico}</span>${label}</a>`).join('');
    document.title = `${title} · Smart Food Waste`;
    document.body.innerHTML = `<div class="shell"><aside class="sidebar" id="sidebar" aria-label="Main navigation"><a class="brand" href="${ROOT}index.html"><span class="logo">🌿</span>Smart Food Waste</a><nav class="nav">${nav}</nav>
      <p class="tiny faint" style="margin:1.5rem .6rem">Student prototype · demo data is flagged · not a real donation service</p></aside>
      <div class="main"><header class="topbar"><button class="btn sm menu-btn" id="menu" aria-label="Open menu">☰</button><h1>${esc(title)}</h1>
        <div class="notif"><button class="btn sm" id="bell" aria-label="Notifications">🔔<span class="dot hidden" id="bell-n"></span></button><div class="dropdown hidden" id="notif-box"></div></div>
        <div class="row"><span class="small muted" style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(u.email)}">${esc(u.name)}</span><span class="badge">${esc(role)}</span><button class="btn sm" id="logout">Log out</button></div></header>
      <main class="content" id="view"></main></div></div>`;
    $('#logout').onclick = SFW.logout;
    const sb = $('#sidebar');
    $('#menu').onclick = () => { sb.classList.toggle('open'); if (sb.classList.contains('open')) { const s = document.createElement('div'); s.className = 'scrim'; s.onclick = () => { sb.classList.remove('open'); s.remove(); }; document.body.appendChild(s); } };
    $('#bell').onclick = async (e) => { e.stopPropagation(); const b = $('#notif-box'); b.classList.toggle('hidden'); if (!b.classList.contains('hidden')) await loadNotifs(true); };
    document.addEventListener('click', (e) => { if (!e.target.closest('.notif')) $('#notif-box')?.classList.add('hidden'); });
    loadNotifs(false); setInterval(() => loadNotifs(false), 30000);
    // refresh session info in background (picks up suspension / org status changes)
    SFW.api('/auth/me').then((r) => { SFW.setSession(SFW.token(), r.user); SFW.org = r.organization; }).catch(() => {});
    return $('#view');
  };
  async function loadNotifs(render) {
    try {
      const r = await SFW.api('/notifications'); const n = $('#bell-n'); if (!n) return;
      n.textContent = r.unread; n.classList.toggle('hidden', !r.unread);
      if (render) {
        const b = $('#notif-box');
        b.innerHTML = (r.notifications.length ? `<div class="item row between"><b>Notifications</b><button class="btn sm" id="read-all">Mark all read</button></div>` + r.notifications.map((x) => `<div class="item ${x.read ? '' : 'unread'}"><a href="${SFW.root.replace(/^$/, '')}${esc((x.link || '#').replace(/^\//, (SFW.root === '../' ? '../' : '')))}" data-nid="${x._id}">${esc(x.title)}</a><div>${esc(x.message)}</div><div class="tiny faint">${SFW.fmtDate(x.createdAt)}</div></div>`).join('') : '<div class="item muted">No notifications yet.</div>');
        const ra = $('#read-all'); if (ra) ra.onclick = async () => { await SFW.api('/notifications/read-all', { method: 'POST' }); loadNotifs(true); };
        $$('[data-nid]', b).forEach((a) => a.addEventListener('click', () => SFW.api(`/notifications/${a.dataset.nid}/read`, { method: 'POST' }).catch(() => {})));
      }
    } catch { /* ignore */ }
  }
  SFW.pages = {};   // role scripts register page renderers here
  SFW.boot = async function () {
    const { role, page, title } = document.body.dataset;
    if (!role) return;
    const view = await SFW.initShell(role, page, title); if (!view) return;
    SFW.loading(view);
    try { await SFW.pages[role + ':' + page](view); } catch (e) { SFW.error(view, e); console.error(e); }
  };
})();
