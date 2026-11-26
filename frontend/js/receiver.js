/* Receiver / NGO pages. Registers SFW.pages['receiver:*'] renderers. No inline handlers (CSP). */
(function () {
  const { esc, $, $$ } = SFW;
  const api = SFW.api;

  /* ---------- shared helpers ---------- */
  const getOrg = async () => (await api('/organization/me')).organization;
  const OPEN = ['Pending', 'Accepted', 'Picked Up'];
  const REQ_BADGE = (s) => SFW.badge(s === 'Pending' ? 'Pending' : s);
  const opts = (list, sel, all) => (all !== undefined ? `<option value="">${esc(all)}</option>` : '') + list.map((x) => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const checks = (name, list, sel) => list.map((x) => `<label><input type="checkbox" name="${name}" value="${esc(x)}" ${(sel || []).includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('');
  const meta = (() => { let p; return () => (p = p || api('/meta')); })();

  /** Banner explaining verification state; returns '' when verified. */
  function verifBanner(org, { always = false } = {}) {
    if (!org) return '';
    const s = org.verificationStatus;
    if (s === 'verified') return always ? '<div class="banner ok">✅ <b>Verified organization.</b> You can request donations that match your categories and storage.</div>' : '';
    if (s === 'rejected') return `<div class="banner bad">❌ <b>Verification rejected.</b> ${org.verificationNote ? 'Reason: ' + esc(org.verificationNote) + '. ' : ''}You cannot request donations until the organization is verified. Update your organization name, registration number or description on the <a href="profile.html">Profile</a> page to resubmit it for review.</div>`;
    return '<div class="banner warn">⏳ <b>Verification pending.</b> An administrator must verify your organization before you can request donations. You can browse donations in the meantime.</div>';
  }
  const intakeBanner = (org) => (org && org.verificationStatus === 'verified' && !org.isAvailable
    ? '<div class="banner warn">⏸️ Your organization has <b>paused intake</b>, so no donation is currently marked suitable for you. Resume intake on your <a href="profile.html">Profile</a>.</div>' : '');

  function pager(el, { page, limit, total }, onPage) {
    const pages = Math.max(1, Math.ceil(total / limit));
    if (pages <= 1) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="row between mt"><button class="btn sm" data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''}>← Previous</button><span class="small muted">Page ${page} of ${pages} · ${total} donations</span><button class="btn sm" data-p="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next →</button></div>`;
    $$('button[data-p]', el).forEach((b) => b.addEventListener('click', () => onPage(+b.dataset.p)));
  }
  const cardHref = (d) => `donation.html?id=${encodeURIComponent(d._id)}`;
  const cardActions = (d) => `<a class="btn sm primary" href="${esc(cardHref(d))}">View details</a>`;
  const cards = (list, opt = {}) => `<div class="dcards">${list.map((d) => SFW.donationCard(d, { href: esc(cardHref(d)), actions: cardActions(d), showMatch: true, ...opt })).join('')}</div>`;
  const dname = (d) => (d ? (d.businessName || d.name || '—') : '—');

  /* ---------- request card (My Requests / dashboard / history) ---------- */
  function contactBlock(r) {
    const dn = r.donor || {};
    if (['Accepted', 'Picked Up', 'Completed'].includes(r.status)) {
      const bits = [dn.phone && `📞 <a href="tel:${esc(dn.phone)}">${esc(dn.phone)}</a>`, dn.email && `✉️ <a href="mailto:${esc(dn.email)}">${esc(dn.email)}</a>`].filter(Boolean);
      return `<div class="req-contact small"><b>Donor contact</b> · ${esc(dname(dn))}${bits.length ? '<br>' + bits.join(' &nbsp; ') : '<br><span class="muted">No phone or email on file.</span>'}</div>`;
    }
    if (['Pending'].includes(r.status)) return '<div class="small muted">Donor contact details are shared once the donor accepts your request.</div>';
    return '';
  }
  function actionButtons(r) {
    const b = [];
    if (r.status === 'Accepted') b.push(`<button class="btn sm primary" data-act="pickup" data-id="${esc(r._id)}">Mark picked up</button>`);
    if (r.status === 'Picked Up') b.push(`<button class="btn sm ok" data-act="complete" data-id="${esc(r._id)}">Mark completed</button>`);
    if (['Pending', 'Accepted'].includes(r.status)) b.push(`<button class="btn sm danger" data-act="cancel" data-id="${esc(r._id)}">Cancel request</button>`);
    return b.join('');
  }
  function requestCard(r, { actions = true } = {}) {
    const d = r.donation || {};
    return `<article class="req-card card" data-rid="${esc(r._id)}">
      <div class="row between"><h3 style="margin:0">${d._id ? `<a href="donation.html?id=${esc(d._id)}">${esc(d.foodName)}</a>` : 'Donation removed'}</h3>${REQ_BADGE(r.status)}</div>
      <div class="meta"><span>📦 ${SFW.fmtKg(r.requestedQuantityKg)} requested</span>${d.category ? `<span>🏷️ ${esc(d.category)}</span>` : ''}${d.location ? `<span>📍 ${esc(d.location.address ? d.location.address + ', ' : '')}${esc(d.location.city)}</span>` : ''}
        ${d.pickupDeadline ? `<span>⏰ Deadline ${SFW.fmtDate(d.pickupDeadline)}</span>` : ''}<span>🗓️ Requested ${SFW.fmtDate(r.createdAt)}</span>${r.proposedPickupTime ? `<span>🚚 Proposed pickup ${SFW.fmtDate(r.proposedPickupTime)}</span>` : ''}</div>
      ${SFW.stepper(r.status === 'Pending' ? 'Requested' : r.status)}
      ${r.message ? `<div class="small"><b>Your message:</b> ${esc(r.message)}</div>` : ''}
      ${r.responseNote ? `<div class="small"><b>Donor note:</b> ${esc(r.responseNote)}</div>` : ''}
      ${r.status === 'Rejected' ? '<div class="banner bad small" style="margin:0">The donor declined this request. You can browse other donations.</div>' : ''}
      ${r.status === 'Expired' ? '<div class="banner warn small" style="margin:0">This request expired because the pickup deadline passed.</div>' : ''}
      ${contactBlock(r)}
      ${actions ? `<div class="row">${actionButtons(r)}</div>` : ''}</article>`;
  }
  /** Delegated handler for cancel / pickup / complete buttons. onDone() reloads the list. */
  function bindRequestActions(root, onDone) {
    root.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]'); if (!btn) return;
      const { act, id } = btn.dataset;
      const cfg = {
        cancel: { msg: 'Cancel this pickup request? If it was already accepted, the reserved quantity is released for other receivers.', ok: 'Cancel request', danger: true, path: 'cancel', done: 'Request cancelled' },
        pickup: { msg: 'Confirm that you have collected this food?', ok: 'Mark picked up', path: 'pickup', done: 'Marked as picked up' },
        complete: { msg: 'Mark this collection as completed? It will then appear in your collection history.', ok: 'Mark completed', path: 'complete', done: 'Collection completed. Thank you!' },
      }[act];
      if (!cfg || !(await SFW.confirm(cfg.msg, { okText: cfg.ok, danger: !!cfg.danger }))) return;
      const r = await SFW.act(btn, () => api(`/requests/${id}/${cfg.path}`, { method: 'POST' }), cfg.done);
      if (r) onDone();
    });
  }

  /* =========================================================
     DASHBOARD
     ========================================================= */
  SFW.pages['receiver:dashboard'] = async (view) => {
    const [org, mine, urgent, near] = await Promise.all([
      getOrg(), api('/requests/mine'),
      api('/donations?urgent=true&limit=3').catch(() => ({ donations: [], total: 0 })),
      api('/donations/nearby?limit=3').catch(() => ({ donations: [], total: 0 })),
    ]);
    const reqs = mine.requests;
    const count = (...s) => reqs.filter((r) => s.includes(r.status)).length;
    const done = reqs.filter((r) => r.status === 'Completed');
    const kg = done.reduce((t, r) => t + r.requestedQuantityKg, 0);
    view.innerHTML = `
      ${verifBanner(org, { always: true })}${intakeBanner(org)}
      <div class="grid g4 mb">
        <div class="card stat"><span class="v">${near.total}</span><span class="l">Suitable donations nearby</span></div>
        <div class="card stat"><span class="v">${count('Pending')}</span><span class="l">Requests awaiting donor</span></div>
        <div class="card stat"><span class="v">${count('Accepted', 'Picked Up')}</span><span class="l">Accepted / to complete</span></div>
        <div class="card stat"><span class="v">${SFW.fmtKg(kg)}</span><span class="l">Collected (${done.length} completed)</span></div>
      </div>
      <div class="grid g2 mb">
        <div class="card"><h3>${esc(org.orgName)}</h3>
          <div class="small muted">${esc(org.orgType)} · ${esc(org.location?.city || 'No city set')} · capacity ${SFW.fmtKg(org.capacityKg)} per pickup</div>
          <div class="row mt">${SFW.badge(org.verificationStatus, 'Verification: ' + org.verificationStatus)} ${org.isAvailable ? '<span class="badge ok">Accepting donations</span>' : '<span class="badge warn">Intake paused</span>'}</div>
          <p class="small mt">Accepts: ${(org.acceptedCategories || []).map((c) => `<span class="badge gray">${esc(c)}</span>`).join(' ') || '—'}</p>
          <a class="btn sm" href="profile.html">Edit organization</a></div>
        <div class="card"><h3>Quick actions</h3><div class="row"><a class="btn primary" href="available.html">Browse donations</a><a class="btn" href="nearby.html">Nearby</a><a class="btn" href="requests.html">My requests</a></div>
          <p class="small muted mt">Risk and priority labels come from a prototype ML model trained on synthetic data plus configurable rules. They help you spot food that may go uncollected; they are not a food-safety guarantee.</p></div>
      </div>
      <div class="row between"><h2>🚨 Urgent donations</h2><a href="available.html?urgent=true" class="small">View all urgent →</a></div>
      <div id="urgent" class="mb"></div>
      <div class="row between"><h2>🧭 Closest suitable donations</h2><a href="nearby.html" class="small">View nearby →</a></div>
      <div id="near" class="mb"></div>
      <div class="row between"><h2>Recent requests</h2><a href="requests.html" class="small">All requests →</a></div>
      <div id="recent"></div>`;
    const u = $('#urgent', view), n = $('#near', view), rc = $('#recent', view);
    if (urgent.donations.length) u.innerHTML = cards(urgent.donations); else SFW.empty(u, 'No urgent donations right now.', '👍');
    if (near.donations.length) n.innerHTML = cards(near.donations);
    else SFW.empty(n, org.verificationStatus !== 'verified' ? 'Suitable donations appear here once your organization is verified.' : 'No donations currently match your categories, storage and location.');
    if (reqs.length) { rc.innerHTML = reqs.slice(0, 4).map((r) => requestCard(r, { actions: false })).join('<div style="height:.8rem"></div>'); } else SFW.empty(rc, 'You have not made any requests yet.', '📨');
  };

  /* =========================================================
     AVAILABLE DONATIONS
     ========================================================= */
  SFW.pages['receiver:available'] = async (view) => {
    const [m, org] = await Promise.all([meta(), getOrg()]);
    const st = { page: 1, limit: 12 };
    const init = { urgent: SFW.qs('urgent') === 'true', q: SFW.qs('q') || '' };
    view.innerHTML = `${verifBanner(org)}${intakeBanner(org)}
      <form class="card mb" id="f" role="search" aria-label="Filter donations">
        <div class="inline-filters">
          <div style="flex:2 1 220px"><label for="f-q">Search food name</label><input id="f-q" type="search" placeholder="e.g. biryani, bread" value="${esc(init.q)}"></div>
          <div><label for="f-cat">Category</label><select id="f-cat">${opts(m.categories, '', 'All categories')}</select></div>
          <div><label for="f-city">City</label><select id="f-city">${opts(m.cities, '', 'All cities')}</select></div>
          <div><label for="f-st">Storage</label><select id="f-st">${opts(m.storage, '', 'Any storage')}</select></div>
          <div><label for="f-risk">Risk</label><select id="f-risk">${opts(['Low', 'Medium', 'High'], '', 'Any risk')}</select></div>
          <div><label for="f-pri">Priority</label><select id="f-pri">${opts(['Low', 'Medium', 'High'], '', 'Any priority')}</select></div>
          <div><label for="f-sort">Sort by</label><select id="f-sort"><option value="priority">Priority (most urgent first)</option><option value="deadline">Pickup deadline (soonest)</option><option value="newest">Newest</option><option value="quantity">Largest quantity</option><option value="distance">Distance from my organization</option></select></div>
        </div>
        <div class="row between"><label class="row" style="margin:0;font-weight:500"><input type="checkbox" id="f-urg" ${init.urgent ? 'checked' : ''}> Urgent only</label><button type="button" class="btn sm" id="f-reset">Reset filters</button></div>
      </form>
      <div id="count" class="small muted mb" aria-live="polite"></div><div id="list"></div><div id="pager"></div>`;
    const list = $('#list', view), pg = $('#pager', view), cnt = $('#count', view);
    async function load() {
      SFW.loading(list); pg.innerHTML = '';
      const p = new URLSearchParams({ page: st.page, limit: st.limit, sort: $('#f-sort', view).value });
      [['q', 'f-q'], ['category', 'f-cat'], ['city', 'f-city'], ['storage', 'f-st'], ['risk', 'f-risk'], ['priority', 'f-pri']].forEach(([k, id]) => { const v = $('#' + id, view).value.trim(); if (v) p.set(k, v); });
      if ($('#f-urg', view).checked) p.set('urgent', 'true');
      try {
        const r = await api('/donations?' + p);
        cnt.textContent = `${r.total} donation${r.total === 1 ? '' : 's'} found`;
        if (!r.donations.length) { SFW.empty(list, 'No donations match these filters. Try clearing some filters.'); return; }
        list.innerHTML = cards(r.donations);
        pager(pg, r, (n) => { st.page = n; load(); window.scrollTo({ top: 0 }); });
      } catch (e) { cnt.textContent = ''; SFW.error(list, e); }
    }
    const reset = () => { st.page = 1; load(); };
    $$('select,input[type=checkbox]', $('#f', view)).forEach((el) => el.addEventListener('change', reset));
    $('#f-q', view).addEventListener('input', SFW.debounce(reset, 350));
    $('#f', view).addEventListener('submit', (e) => { e.preventDefault(); reset(); });
    $('#f-reset', view).addEventListener('click', () => { $('#f', view).reset(); $('#f-q', view).value = ''; $('#f-urg', view).checked = false; reset(); });
    load();
  };

  /* =========================================================
     NEARBY
     ========================================================= */
  SFW.pages['receiver:nearby'] = async (view) => {
    const org = await getOrg();
    const hasLoc = org.location && (org.location.city || org.location.lat != null);
    view.innerHTML = `${verifBanner(org)}${intakeBanner(org)}
      ${hasLoc ? '' : '<div class="banner warn">Your organization has no location yet, so distances cannot be calculated. Add a city on your <a href="profile.html">Profile</a>.</div>'}
      <div class="card mb"><div class="row between"><div><h3 style="margin:0">Suitable donations near ${esc(org.location?.city || 'you')}</h3><p class="small muted" style="margin:.2rem 0 0">Only donations matching your accepted categories and storage are listed, closest first. Distances are straight-line and approximate (estimated from city centres when exact coordinates are missing).</p></div>
        <div style="min-width:200px"><label for="radius">Radius</label><select id="radius"><option value="5">Within 5 km</option><option value="10">Within 10 km</option><option value="25" selected>Within 25 km</option><option value="50">Within 50 km</option><option value="100">Within 100 km</option><option value="any">Any distance</option></select></div></div></div>
      <div id="count" class="small muted mb" aria-live="polite"></div><div id="list"></div>`;
    const list = $('#list', view), cnt = $('#count', view); let all = null;
    async function fetchAll() {
      const out = []; let page = 1, total = 0;
      do { const r = await api(`/donations/nearby?limit=50&page=${page}`); out.push(...r.donations); total = r.total; page++; } while (out.length < total && page <= 10);
      return out;
    }
    function render() {
      const v = $('#radius', view).value; const km = v === 'any' ? Infinity : +v;
      const items = all.filter((d) => (d.match?.distanceKm == null ? km === Infinity : d.match.distanceKm <= km));
      cnt.textContent = `${items.length} suitable donation${items.length === 1 ? '' : 's'}${v === 'any' ? '' : ' within ' + v + ' km'} of ${all.length} suitable in total`;
      if (items.length) list.innerHTML = cards(items);
      else SFW.empty(list, all.length ? 'Nothing within this radius. Try a larger radius.' : (org.verificationStatus !== 'verified' ? 'Suitable donations appear once your organization is verified.' : 'No donations currently match your categories, storage and location.'), '🧭');
    }
    SFW.loading(list);
    try { all = await fetchAll(); render(); } catch (e) { SFW.error(list, e); }
    $('#radius', view).addEventListener('change', () => all && render());
  };

  /* =========================================================
     DONATION DETAILS
     ========================================================= */
  SFW.pages['receiver:donation'] = async (view) => {
    const id = SFW.qs('id');
    if (!id) { SFW.empty(view, 'No donation selected. Pick one from Available Donations.'); return; }
    const [{ donation: d }, org] = await Promise.all([api('/donations/' + encodeURIComponent(id)), getOrg()]);
    document.title = `${d.foodName} · Smart Food Waste`;
    const my = d.myRequest;
    const myOpen = my && OPEN.includes(my.status);
    const active = ['Available', 'Requested', 'Accepted'].includes(d.status) && new Date(d.pickupDeadline) > Date.now() && d.remainingQuantityKg > 0;
    const m = d.match || { ok: false, reasons: [] };
    const cap = Math.floor(Math.min(d.remainingQuantityKg, org.capacityKg) * 10) / 10;
    const storOk = d.storageCondition === 'Frozen' ? (org.storageCapabilities || []).includes('Frozen') : d.storageCondition === 'Refrigerated' ? ((org.storageCapabilities || []).includes('Refrigerated') || (org.storageCapabilities || []).includes('Frozen')) : true;
    const catOk = (org.acceptedCategories || []).includes(d.category);
    const li = (ok, t) => `<li class="${ok ? 'ok' : 'no'}"><span aria-hidden="true">${ok ? '✔' : '✖'}</span> ${esc(t)}</li>`;
    const imgs = (d.images || []).map((u) => `<a href="${esc(SFW.imgUrl(u))}" target="_blank" rel="noopener"><img src="${esc(SFW.imgUrl(u))}" alt="Photo of ${esc(d.foodName)}" loading="lazy"></a>`).join('');

    // contact only when the backend returns it (accepted requests)
    let contact = '';
    if (my && ['Accepted', 'Picked Up', 'Completed'].includes(my.status)) {
      try {
        const mine = (await api('/requests/mine')).requests.find((r) => r._id === my._id);
        if (mine) contact = contactBlock(mine);
      } catch { /* ignore */ }
    }

    let requestPanel;
    const reqSummary = (r) => `<div class="req-summary"><div class="row between"><b>Your request</b>${REQ_BADGE(r.status)}</div><div class="small">${SFW.fmtKg(r.requestedQuantityKg)} requested · ${SFW.fmtDate(r.createdAt)}</div>${r.message ? `<div class="small">“${esc(r.message)}”</div>` : ''}${r.responseNote ? `<div class="small"><b>Donor note:</b> ${esc(r.responseNote)}</div>` : ''}</div>`;
    if (myOpen) {
      requestPanel = `${reqSummary(my)}${contact}<div class="row mt">${actionButtons(my)}<a class="btn sm" href="requests.html">Open My Requests</a></div>`;
    } else {
      const blockers = [];
      if (org.verificationStatus !== 'verified') blockers.push(org.verificationStatus === 'rejected' ? 'Your organization verification was rejected, so requesting is disabled.' : 'Your organization is awaiting verification. Only verified receivers can request donations.');
      if (!active) blockers.push('This donation is no longer open for requests (closed, expired or fully allocated).');
      if (org.verificationStatus === 'verified' && active && !m.ok) blockers.push('Not suitable for your organization: ' + m.reasons.join('; ') + '.');
      if (active && org.verificationStatus === 'verified' && m.ok && cap < 0.5) blockers.push('Not enough quantity remains for a minimum request of 0.5 kg.');
      const dis = blockers.length ? 'disabled' : '';
      requestPanel = `${my ? `<div class="banner info small">${reqSummary(my)}</div>` : ''}
        ${blockers.length ? `<div class="banner ${org.verificationStatus !== 'verified' ? 'warn' : 'bad'}" id="blocked"><b>Requesting is disabled.</b><ul style="margin:.3rem 0 0 1.1rem;padding:0">${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
        <form id="rf" novalidate aria-label="Request pickup">
          <div class="field"><label for="rq-qty">Quantity to request (kg) *</label><input id="rq-qty" name="quantityKg" type="number" step="0.5" min="0.5" max="${cap || 0.5}" value="${cap >= 0.5 ? Math.min(cap, Math.max(0.5, Math.floor(d.remainingQuantityKg))) : ''}" ${dis}>
            <div class="hint">Max ${cap > 0 ? cap : 0} kg: the smaller of what remains (${SFW.fmtKg(d.remainingQuantityKg)}) and your organization's capacity (${SFW.fmtKg(org.capacityKg)}). Requesting less leaves the rest for others.</div><div class="err" data-for="quantityKg"></div></div>
          <div class="field"><label for="rq-time">Proposed pickup time (optional)</label><input id="rq-time" name="proposedPickupTime" type="datetime-local" min="${SFW.toLocalInput(Date.now())}" max="${SFW.toLocalInput(d.pickupDeadline)}" ${dis}><div class="err" data-for="proposedPickupTime"></div></div>
          <div class="field"><label for="rq-msg">Message to donor (optional)</label><textarea id="rq-msg" name="message" maxlength="500" placeholder="Who will collect, vehicle, anything the donor should know" ${dis}></textarea><div class="err" data-for="message"></div></div>
          <button class="btn primary lg" type="submit" ${dis}>Request pickup</button>
          <p class="tiny faint mt">The donor will review your request. Contact details are shared only after they accept.</p></form>`;
    }
    const donorLine = d.donor ? `${esc(dname(d.donor))}${d.donor.donorType ? ' (' + esc(d.donor.donorType) + ')' : ''}` : '—';
    view.innerHTML = `
      <p class="small"><a href="available.html">← Back to Available Donations</a></p>
      ${verifBanner(org)}
      <div class="detail">
        <div class="stack">
          <div class="card">
            <div class="row between"><h2 style="margin:0">${esc(d.foodName)}</h2><div class="row">${SFW.badge(d.status)}</div></div>
            ${SFW.stepper(d.status)}
            ${imgs ? `<div class="gallery mb">${imgs}</div>` : ''}
            <div class="grid g2 facts">
              <div><span>Quantity available</span><b>${SFW.fmtKg(d.remainingQuantityKg)}${d.remainingQuantityKg !== d.quantityKg ? ` of ${SFW.fmtKg(d.quantityKg)}` : ''}</b></div>
              <div><span>Category</span><b>${esc(d.category)}</b></div>
              <div><span>Pickup deadline</span><b>${SFW.fmtDate(d.pickupDeadline)}</b></div>
              <div><span>Time left</span><b>${SFW.timeLeft(d.pickupDeadline)}</b></div>
              <div><span>Available from</span><b>${SFW.fmtDate(d.availableFrom)}</b></div>
              <div><span>Prepared at</span><b>${d.preparedAt ? SFW.fmtDate(d.preparedAt) : 'Not stated'}</b></div>
              <div><span>Storage</span><b>❄️ ${esc(d.storageCondition)}</b></div>
              <div><span>Perishable</span><b>${d.perishable ? 'Yes' : 'No'}</b></div>
              <div><span>Pickup location</span><b>📍 ${esc(d.location?.address)}, ${esc(d.location?.city)}</b></div>
              <div><span>Donor</span><b>${donorLine}</b></div>
            </div>
            <h3 class="mt">Allergens &amp; ingredients</h3>
            <p style="margin-bottom:.4rem"><span class="badge warn">${esc(d.allergenInfo || 'None specified')}</span></p>
            ${d.allergenNotes ? `<p class="small">${esc(d.allergenNotes)}</p>` : ''}
            <p class="small"><b>Ingredients:</b> ${d.ingredients ? esc(d.ingredients) : '<span class="muted">Not provided</span>'}</p>
            <p class="tiny faint">Allergen information is donor-supplied and unverified. Check with the donor before serving to people with allergies.</p>
          </div>
          <div class="card"><h3>Risk &amp; priority</h3>${SFW.priorityPanel(d)}</div>
        </div>
        <div class="stack">
          <div class="card" id="reqcard"><h3>Request this donation</h3>${requestPanel}</div>
          <div class="card"><h3>Match for ${esc(org.orgName)}</h3>
            <div class="banner ${m.ok ? 'ok' : 'warn'} small">${m.ok ? '✅ This donation is suitable for your organization.' : '⚠️ Not suitable: ' + esc(m.reasons.join('; '))}</div>
            <ul class="checklist">
              ${li(org.verificationStatus === 'verified', 'Organization verified (' + org.verificationStatus + ')')}
              ${li(org.isAvailable, org.isAvailable ? 'Accepting donations' : 'Intake paused')}
              ${li(catOk, catOk ? `You accept ${d.category}` : `You do not accept ${d.category}`)}
              ${li(storOk, storOk ? `Storage OK for ${d.storageCondition}` : `No ${d.storageCondition} storage capability`)}
              ${li(d.remainingQuantityKg <= org.capacityKg, d.remainingQuantityKg <= org.capacityKg ? `Fits your capacity (${SFW.fmtKg(org.capacityKg)})` : `Larger than your capacity (${SFW.fmtKg(org.capacityKg)}): request a part of it`)}
            </ul>
            <p class="small">🧭 ${m.distanceKm != null ? `About <b>${m.distanceKm} km</b> from your organization${m.distanceApprox ? ' (estimated from city centres)' : ''}.` : 'Distance unknown: add your location on the profile page.'}</p>
          </div>
        </div>
      </div>`;
    bindRequestActions($('#reqcard', view), () => location.reload());
    const form = $('#rf', view);
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.querySelector('[disabled]')) return;
      SFW.fieldErrors(form, { details: [] });
      const qty = parseFloat(form.quantityKg.value);
      if (!Number.isFinite(qty) || qty < 0.5 || qty > cap) { SFW.fieldErrors(form, { details: [{ field: 'quantityKg', message: `Enter a quantity between 0.5 and ${cap} kg` }] }); return; }
      const body = { donationId: d._id, quantityKg: qty };
      if (form.message.value.trim()) body.message = form.message.value.trim();
      if (form.proposedPickupTime.value) body.proposedPickupTime = new Date(form.proposedPickupTime.value).toISOString();
      const btn = form.querySelector('button[type=submit]');
      try {
        await SFW.act(btn, async () => { await api('/requests', { method: 'POST', body }); }, 'Pickup request sent to the donor');
        // SFW.act swallows errors into a toast; detect success by reloading state
        const fresh = (await api('/donations/' + encodeURIComponent(id))).donation;
        if (fresh.myRequest && fresh.myRequest._id !== my?._id) location.reload();
      } catch (err) { SFW.toast(err.message, 'bad'); }
    });
  };

  /* =========================================================
     MY REQUESTS
     ========================================================= */
  SFW.pages['receiver:requests'] = async (view) => {
    const STAT = ['Pending', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'];
    view.innerHTML = `<div class="row between mb"><div style="min-width:220px"><label for="rs">Filter by status</label><select id="rs">${opts(STAT, SFW.qs('status') || '', 'All statuses')}</select></div><a class="btn" href="available.html">Find more donations</a></div>
      <div id="count" class="small muted mb" aria-live="polite"></div><div id="list" class="stack"></div>`;
    const list = $('#list', view);
    async function load() {
      SFW.loading(list);
      const s = $('#rs', view).value;
      try {
        const r = (await api('/requests/mine' + (s ? '?status=' + encodeURIComponent(s) : ''))).requests;
        $('#count', view).textContent = `${r.length} request${r.length === 1 ? '' : 's'}`;
        if (!r.length) { SFW.empty(list, s ? `No ${s} requests.` : 'You have not requested any donations yet. Browse Available Donations to get started.', '📨'); return; }
        list.innerHTML = r.map((x) => requestCard(x)).join('');
      } catch (e) { SFW.error(list, e); }
    }
    $('#rs', view).addEventListener('change', load);
    bindRequestActions(view, load);
    load();
  };

  /* =========================================================
     HISTORY
     ========================================================= */
  SFW.pages['receiver:history'] = async (view) => {
    const rows = (await api('/requests/mine?status=Completed')).requests
      .sort((a, b) => new Date(b.completedAt || b.updatedAt) - new Date(a.completedAt || a.updatedAt));
    const kg = rows.reduce((t, r) => t + r.requestedQuantityKg, 0);
    const donors = new Set(rows.map((r) => String(r.donor?._id || ''))).size;
    const byCat = {};
    rows.forEach((r) => { const c = r.donation?.category || 'Other'; byCat[c] = (byCat[c] || 0) + r.requestedQuantityKg; });
    const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const max = catRows.length ? catRows[0][1] : 1;
    view.innerHTML = `<div class="grid g3 mb">
        <div class="card stat"><span class="v">${rows.length}</span><span class="l">Completed collections</span></div>
        <div class="card stat"><span class="v">${SFW.fmtKg(kg)}</span><span class="l">Total food collected</span></div>
        <div class="card stat"><span class="v">${donors}</span><span class="l">Different donors</span></div></div>
      ${rows.length ? `<div class="grid g2 mb"><div class="card"><h3>Collected by category</h3>${catRows.map(([c, v]) => `<div class="bar-row"><span>${esc(c)}</span><div class="meter"><i style="width:${Math.max(4, (v / max) * 100)}%"></i></div><b>${SFW.fmtKg(v)}</b></div>`).join('')}</div>
        <div class="card soft"><h3>About these numbers</h3><p class="small muted">Totals count the quantity you requested and the donor accepted, for collections both sides completed in this prototype. Quantities are as entered by users and are not independently measured.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Completed</th><th>Food</th><th>Category</th><th>Quantity</th><th>Donor</th><th>Pickup location</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${SFW.fmtDate(r.completedAt || r.updatedAt)}</td><td>${r.donation?._id ? `<a href="donation.html?id=${esc(r.donation._id)}">${esc(r.donation.foodName)}</a>` : '—'}</td><td>${esc(r.donation?.category || '—')}</td><td>${SFW.fmtKg(r.requestedQuantityKg)}</td><td>${esc(dname(r.donor))}</td><td>${esc(r.donation?.location?.city || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : ''}`;
    if (!rows.length) { const e = document.createElement('div'); view.appendChild(e); SFW.empty(e, 'No completed collections yet. Completed pickups will be listed here.', '✅'); }
  };

  /* =========================================================
     PROFILE
     ========================================================= */
  SFW.pages['receiver:profile'] = async (view) => {
    const [{ user, organization: org }, m] = await Promise.all([api('/auth/me'), meta()]);
    const loc = org.location || {};
    const ST = m.storage;
    view.innerHTML = `${verifBanner(org, { always: true })}
      <div class="grid g2">
        <div class="stack">
          <form class="card" id="uf" novalidate><h3>Account</h3>
            <div class="field"><label for="u-name">Your name *</label><input id="u-name" name="name" value="${esc(user.name)}" maxlength="100" required><div class="err" data-for="name"></div></div>
            <div class="field"><label for="u-email">Email</label><input id="u-email" value="${esc(user.email)}" disabled><div class="hint">Email cannot be changed.</div></div>
            <div class="field"><label for="u-phone">Phone</label><input id="u-phone" name="phone" value="${esc(user.phone || '')}" maxlength="20" inputmode="tel"><div class="err" data-for="phone"></div></div>
            <button class="btn primary" type="submit">Save account</button></form>
          <form class="card" id="pf" novalidate><h3>Change password</h3>
            <div class="field"><label for="p-cur">Current password</label><input id="p-cur" name="currentPassword" type="password" autocomplete="current-password"></div>
            <div class="field"><label for="p-new">New password</label><input id="p-new" name="newPassword" type="password" autocomplete="new-password"><div class="hint">8-72 characters with at least one letter and one number.</div><div class="err" data-for="password"></div></div>
            <div class="field"><label for="p-new2">Confirm new password</label><input id="p-new2" name="confirm" type="password" autocomplete="new-password"><div class="err" id="p-conf"></div></div>
            <button class="btn" type="submit">Update password</button></form>
        </div>
        <form class="card" id="of" novalidate><h3>Organization</h3>
          <div class="row mb">${SFW.badge(org.verificationStatus, 'Verification: ' + org.verificationStatus)}${org.verifiedAt ? `<span class="tiny faint">since ${SFW.fmtDate(org.verifiedAt)}</span>` : ''}</div>
          ${org.verificationStatus === 'rejected' && org.verificationNote ? `<div class="banner bad small"><b>Rejection reason:</b> ${esc(org.verificationNote)}</div>` : ''}
          <div class="field"><label for="o-name">Organization name *</label><input id="o-name" name="orgName" value="${esc(org.orgName)}" maxlength="150"><div class="err" data-for="orgName"></div></div>
          <div class="grid g2">
            <div class="field"><label for="o-type">Type *</label><select id="o-type" name="orgType">${opts(m.orgTypes, org.orgType)}</select></div>
            <div class="field"><label for="o-reg">Registration number</label><input id="o-reg" name="registrationNumber" value="${esc(org.registrationNumber || '')}" maxlength="60"></div>
          </div>
          <div class="field"><label for="o-contact">Contact person</label><input id="o-contact" name="contactPerson" value="${esc(org.contactPerson || '')}" maxlength="100"></div>
          <div class="field"><label for="o-desc">Description</label><textarea id="o-desc" name="description" maxlength="600">${esc(org.description || '')}</textarea><div class="err" data-for="description"></div></div>
          ${org.verificationStatus === 'rejected' ? '<p class="tiny muted">Changing the name, registration number or description of a rejected organization sends it back for admin review.</p>' : ''}
          <div class="field"><label for="o-cap">Capacity per pickup (kg) *</label><input id="o-cap" name="capacityKg" type="number" min="1" max="100000" step="1" value="${esc(org.capacityKg)}"><div class="hint">The largest quantity you can accept in a single request.</div><div class="err" data-for="capacityKg"></div></div>
          <div class="field"><label id="l-cats">Accepted food categories *</label><div class="checks" role="group" aria-labelledby="l-cats">${checks('acceptedCategories', m.categories, org.acceptedCategories)}</div><div class="err" data-for="acceptedCategories"></div></div>
          <div class="field"><label id="l-stor">Storage capabilities</label><div class="checks" role="group" aria-labelledby="l-stor">${checks('storageCapabilities', ST, org.storageCapabilities)}</div><div class="hint">Room-temperature food is always accepted. Refrigerated needs Refrigerated (or Frozen); Frozen needs Frozen.</div></div>
          <div class="field"><label for="o-addr">Address</label><input id="o-addr" name="address" value="${esc(loc.address || '')}" maxlength="300"><div class="err" data-for="address"></div></div>
          <div class="grid g3">
            <div class="field"><label for="o-city">City</label><input id="o-city" name="city" value="${esc(loc.city || '')}" list="cities" maxlength="80"><datalist id="cities">${m.cities.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><div class="err" data-for="city"></div></div>
            <div class="field"><label for="o-lat">Latitude</label><input id="o-lat" name="lat" type="number" step="any" min="-90" max="90" value="${loc.lat ?? ''}"><div class="err" data-for="lat"></div></div>
            <div class="field"><label for="o-lng">Longitude</label><input id="o-lng" name="lng" type="number" step="any" min="-180" max="180" value="${loc.lng ?? ''}"><div class="err" data-for="lng"></div></div>
          </div>
          <p class="tiny muted" style="margin-top:-.4rem">Coordinates are optional; without them distance is estimated from the city centre.</p>
          <label class="row field" style="font-weight:500"><input type="checkbox" name="isAvailable" ${org.isAvailable ? 'checked' : ''}> Currently accepting donations (untick to pause intake)</label>
          <button class="btn primary" type="submit">Save organization</button></form>
      </div>`;

    $('#uf', view).addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target;
      const r = await SFW.act(f.querySelector('button'), async () => {
        try { return await api('/auth/me', { method: 'PUT', body: { name: f.name.value.trim(), phone: f.phone.value.trim() || undefined } }); } catch (err) { SFW.fieldErrors(f, err); throw err; }
      }, 'Account saved');
      if (r) { SFW.fieldErrors(f, { details: [] }); SFW.setSession(SFW.token(), r.user); const n = $('.topbar .small.muted'); if (n) n.textContent = r.user.name; }
    });

    $('#pf', view).addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; SFW.fieldErrors(f, { details: [] }); $('#p-conf', f).textContent = '';
      if (!f.currentPassword.value || !f.newPassword.value) { SFW.toast('Enter your current and new password', 'bad'); return; }
      if (f.newPassword.value !== f.confirm.value) { $('#p-conf', f).textContent = 'Passwords do not match'; return; }
      const r = await SFW.act(f.querySelector('button'), async () => {
        try { return await api('/auth/password', { method: 'PUT', body: { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value } }); } catch (err) { SFW.fieldErrors(f, err); throw err; }
      }, 'Password updated');
      if (r) f.reset();
    });

    $('#of', view).addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; SFW.fieldErrors(f, { details: [] });
      const picked = (n) => $$(`input[name=${n}]:checked`, f).map((x) => x.value);
      if (!picked('acceptedCategories').length) { SFW.fieldErrors(f, { details: [{ field: 'acceptedCategories', message: 'Select at least one category' }] }); SFW.toast('Select at least one accepted category', 'bad'); return; }
      const v = (n) => f[n].value.trim();
      const body = { orgName: v('orgName'), orgType: f.orgType.value, registrationNumber: v('registrationNumber') || undefined, contactPerson: v('contactPerson') || undefined,
        description: v('description') || undefined, capacityKg: Number(f.capacityKg.value), acceptedCategories: picked('acceptedCategories'), storageCapabilities: picked('storageCapabilities'),
        isAvailable: f.isAvailable.checked, address: v('address') || undefined, city: v('city') || undefined, lat: v('lat') === '' ? undefined : Number(v('lat')), lng: v('lng') === '' ? undefined : Number(v('lng')) };
      const r = await SFW.act(f.querySelector('button[type=submit]'), async () => {
        try { return await api('/organization/me', { method: 'PUT', body }); } catch (err) { SFW.fieldErrors(f, err); throw err; }
      }, 'Organization saved');
      if (r) SFW.pages['receiver:profile'](view);
    });
  };
})();
