/* Admin pages. Registers SFW.pages['admin:<page>']. No inline handlers (CSP): uses addEventListener / delegation. */
(function () {
  const { esc, $, $$ } = SFW;
  const PER = 10;
  const CAP = 300; // backend list endpoints return at most 300 rows
  const donorName = (d) => (d.donor ? (d.donor.businessName || d.donor.name || '—') : '—');
  const pct = (x) => (x == null ? '—' : Math.round(x * 100) + '%');
  const demoBadge = (o) => (o && o.isDemo ? ' <span class="badge gray" title="Seeded demo record (not real)">demo</span>' : '');
  const q = (obj) => { const p = new URLSearchParams(); Object.entries(obj).forEach(([k, v]) => { if (v) p.set(k, v); }); const s = p.toString(); return s ? '?' + s : ''; };

  /* ---------- pagination helper ---------- */
  function slice(items, state) {
    const pages = Math.max(1, Math.ceil(items.length / PER));
    state.page = Math.min(Math.max(1, state.page || 1), pages);
    return { rows: items.slice((state.page - 1) * PER, state.page * PER), pages };
  }
  function pagerHtml(state, total, pages) {
    if (!total) return '';
    const from = (state.page - 1) * PER + 1, to = Math.min(total, state.page * PER);
    return `<div class="pager"><span>Showing ${from}–${to} of ${total}${total >= CAP ? ` (latest ${CAP} loaded)` : ''}</span><div class="row">
      <button class="btn sm" data-pg="prev" ${state.page <= 1 ? 'disabled' : ''} aria-label="Previous page">‹ Prev</button><span aria-live="polite">Page ${state.page} / ${pages}</span>
      <button class="btn sm" data-pg="next" ${state.page >= pages ? 'disabled' : ''} aria-label="Next page">Next ›</button></div></div>`;
  }
  function bindPager(root, state, draw) {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pg]'); if (!b || b.disabled) return;
      state.page += b.dataset.pg === 'next' ? 1 : -1; draw(); root.scrollIntoView({ block: 'nearest' });
    });
  }
  const filterField = (id, label, inner) => `<div><label for="${id}" class="small">${esc(label)}</label>${inner}</div>`;
  const options = (list, all) => `<option value="">${esc(all)}</option>` + list.map((x) => `<option value="${esc(Array.isArray(x) ? x[0] : x)}">${esc(Array.isArray(x) ? x[1] : x)}</option>`).join('');
  const STATUSES = ['Available', 'Requested', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'];
  const ACTIVE = ['Available', 'Requested', 'Accepted'];

  /* ---------- donation details modal (shared) ---------- */
  const row = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v === undefined || v === null || v === '' ? '—' : v}</dd></div>`;
  /** Opens the details modal. Resolves true when the listing was changed (recalculated / removed). */
  async function openDonation(d) {
    const active = ACTIVE.includes(d.status);
    const imgs = (d.images || []).map((u) => `<img src="${esc(SFW.imgUrl(u))}" alt="Photo of ${esc(d.foodName)}" style="width:96px;height:96px;object-fit:cover;border-radius:10px;border:1px solid var(--line)">`).join('');
    const p = SFW.modal(`<div class="row between"><h3 style="margin:0">${esc(d.foodName)}</h3>${SFW.badge(d.status)}</div>
      <p class="small muted mt">Listed by ${esc(donorName(d))}${d.donor?.donorType ? ` (${esc(d.donor.donorType)})` : ''}${demoBadge(d)}</p>
      ${imgs ? `<div class="row mb">${imgs}</div>` : ''}
      <dl class="dl-grid">
        ${row('Category', esc(d.category))}${row('Quantity', SFW.fmtKg(d.quantityKg))}${row('Remaining (unallocated)', SFW.fmtKg(d.remainingQuantityKg))}
        ${d.status === 'Expired' ? row('Unclaimed at expiry', SFW.fmtKg(d.unclaimedKg)) : ''}
        ${row('Available from', SFW.fmtDate(d.availableFrom))}${row('Pickup deadline', `${SFW.fmtDate(d.pickupDeadline)} <span class="small muted">(${SFW.timeLeft(d.pickupDeadline)})</span>`)}
        ${row('Location', esc([d.location?.address, d.location?.city].filter(Boolean).join(', ')))}${row('Storage', esc(d.storageCondition))}
        ${row('Perishable', d.perishable ? 'Yes' : 'No')}${row('Allergen info', esc(d.allergenInfo))}${row('Allergen notes', esc(d.allergenNotes))}
        ${row('Ingredients', esc(d.ingredients))}${d.statusReason ? row('Status reason', esc(d.statusReason)) : ''}${row('Created', SFW.fmtDate(d.createdAt))}
      </dl>
      <h4>Risk, priority and recommended action</h4>${SFW.priorityPanel(d)}
      <div class="row mt" style="justify-content:flex-end">
        ${active ? '<button class="btn danger" data-act="remove">Remove listing…</button><button class="btn" data-act="recalc">Recalculate priority</button>' : ''}
        <button class="btn primary" data-close>Close</button></div>`);
    const bg = window.__modal; bg.querySelector('.modal').style.maxWidth = '780px';
    $$('[data-act]', bg).forEach((b) => b.addEventListener('click', () => bg.close(b.dataset.act)));
    const act = await p;
    if (act === 'recalc') { const r = await SFW.act(null, () => SFW.api(`/donations/${d._id}/recalculate`, { method: 'POST' }), 'Priority recalculated'); return !!r; }
    if (act === 'remove') {
      const reason = await SFW.promptText(`Remove listing "${d.foodName}"`, { label: 'Reason (sent to the donor and stored with the listing)', required: true, okText: 'Remove listing', placeholder: 'e.g. Not a food item / unsafe / duplicate' });
      if (reason == null) return false;
      if (reason.length < 3) { SFW.toast('Please give a reason of at least 3 characters.', 'bad'); return false; }
      const r = await SFW.act(null, () => SFW.api(`/admin/donations/${d._id}/remove`, { method: 'POST', body: { reason } }), 'Listing removed; donor and receivers notified');
      return !!r;
    }
    return false;
  }
  const donationLookup = (list, id) => list.find((x) => x._id === id);

  /* ======================= DASHBOARD ======================= */
  SFW.pages['admin:dashboard'] = async (view) => {
    const [s, pend, hr, dons, reqs] = await Promise.all([
      SFW.api('/admin/stats'), SFW.api('/admin/organizations?status=pending'), SFW.api('/admin/high-risk'),
      SFW.api('/admin/donations'), SFW.api('/admin/requests'),
    ]);
    const card = (v, l, extra = '', href) => `<div class="card ${extra}"><div class="stat"><span class="v">${esc(v)}</span><span class="l">${href ? `<a href="${href}">${esc(l)}</a>` : esc(l)}</span></div></div>`;
    const pending = pend.organizations, urgent = hr.donations.slice(0, 5);
    const feed = [
      ...dons.donations.slice(0, 8).map((d) => ({ at: d.createdAt, ic: '🍱', href: 'donations.html', html: `<b>${esc(donorName(d))}</b> listed “${esc(d.foodName)}” (${SFW.fmtKg(d.quantityKg)}) ${SFW.badge(d.status)}` })),
      ...reqs.requests.slice(0, 8).map((r) => ({ at: r.createdAt, ic: '📨', href: 'requests.html', html: `<b>${esc(r.organization?.orgName || r.receiver?.name || 'A receiver')}</b> requested “${esc(r.donation?.foodName || 'a donation')}” ${SFW.badge(r.status)}` })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 8);
    view.innerHTML = `
      <div class="banner info small">This dashboard shows only records in this local prototype database, including flagged demo records. Risk predictions come from a prototype model trained on synthetic data.</div>
      <div class="stats" aria-label="Key figures">
        ${card(s.users, 'Users (excl. admins)', '', 'users.html')}${card(s.donors, 'Donors')}${card(s.receivers, 'Receivers')}
        ${card(s.pendingOrgs, 'Pending NGO verifications', s.pendingOrgs ? 'alert' : '', 'verification.html')}${card(s.verifiedOrgs, 'Verified organizations')}
        ${card(s.totalDonations, 'Total donations', '', 'donations.html')}${card(s.active, 'Active listings')}${card(s.requests, 'Pickup requests', '', 'requests.html')}
        ${card(s.completed, 'Completed')}${card(s.expired, 'Expired', '', 'expired.html')}${card(s.cancelled, 'Cancelled')}${card(s.rejected, 'Rejected / removed')}
        ${card(s.highRisk, 'High-risk active', s.highRisk ? 'alert' : '', 'high-risk.html')}${card(s.urgent, 'Urgent now', s.urgent ? 'alert' : '', 'high-risk.html')}${card(SFW.fmtKg(s.completedKg), 'Food completed')}
      </div>
      <div class="grid g2 mt-lg" style="align-items:start">
        <section class="card" aria-labelledby="h-pend"><div class="row between"><h3 id="h-pend" style="margin:0">Pending NGO verifications</h3><a class="btn sm" href="verification.html">Open verification</a></div>
          ${pending.length ? `<ul class="mini-list mt">${pending.slice(0, 5).map((o) => `<li><span><b>${esc(o.orgName)}</b>${demoBadge(o)}<br><span class="cell-sub">${esc(o.orgType)} · ${esc(o.location?.city || '—')} · ${esc(o.user?.email || '')}</span></span><a class="btn sm" href="verification.html">Review</a></li>`).join('')}</ul>${pending.length > 5 ? `<p class="small muted mt">+ ${pending.length - 5} more</p>` : ''}`
            : '<div class="empty" style="margin-top:1rem"><div class="big">✅</div><p>No organizations are waiting for verification.</p></div>'}</section>
        <section class="card" aria-labelledby="h-urg"><div class="row between"><h3 id="h-urg" style="margin:0">Urgent / high-risk donations</h3><a class="btn sm" href="high-risk.html">View all (${hr.donations.length})</a></div>
          ${urgent.length ? `<ul class="mini-list mt">${urgent.map((d) => `<li><span><b>${esc(d.foodName)}</b><br><span class="cell-sub">${esc(donorName(d))} · ${SFW.fmtKg(d.remainingQuantityKg ?? d.quantityKg)} · ${SFW.timeLeft(d.pickupDeadline)}</span></span><span class="row" style="gap:.3rem">${SFW.priorityBadge(d.priority)} ${SFW.riskBadge(d.risk?.level)}</span></li>`).join('')}</ul>`
            : '<div class="empty" style="margin-top:1rem"><div class="big">🌿</div><p>No urgent or high-risk active donations right now.</p></div>'}</section>
      </div>
      <section class="card mt" aria-labelledby="h-act"><h3 id="h-act">Recent activity</h3>
        ${feed.length ? `<ul class="feed">${feed.map((f) => `<li><span class="ic" aria-hidden="true">${f.ic}</span><span><a href="${f.href}" style="color:inherit;text-decoration:none">${f.html}</a></span><span class="when">${SFW.fmtDate(f.at)}</span></li>`).join('')}</ul>` : '<div class="empty"><p>No activity yet.</p></div>'}</section>`;
  };

  /* ======================= USERS ======================= */
  SFW.pages['admin:users'] = async (view) => {
    const st = { page: 1 }; let users = [];
    view.innerHTML = `<div class="inline-filters">
        ${filterField('f-q', 'Search name or email', '<input id="f-q" type="search" placeholder="Search name or email" autocomplete="off">')}
        ${filterField('f-role', 'Role', `<select id="f-role">${options([['donor', 'Donor'], ['receiver', 'Receiver'], ['admin', 'Admin']], 'All roles')}</select>`)}
        ${filterField('f-status', 'Status', `<select id="f-status">${options([['active', 'Active'], ['suspended', 'Suspended']], 'All statuses')}</select>`)}</div>
      <div id="list"></div>`;
    const list = $('#list', view);
    function draw() {
      if (!users.length) return SFW.empty(list, 'No users match these filters.', '👥');
      const { rows, pages } = slice(users, st);
      list.innerHTML = `<div class="table-wrap"><table><caption class="hidden">Users</caption><thead><tr><th>User</th><th>Role</th><th>Details</th><th>Status</th><th>Joined</th><th>Action</th></tr></thead><tbody>${rows.map((u) => {
        const o = u.organization;
        const details = u.role === 'donor' ? `${esc(u.donorType || '—')}${u.businessName ? ' · ' + esc(u.businessName) : ''}<div class="cell-sub">${esc(u.location?.city || '')}</div>`
          : u.role === 'receiver' ? (o ? `<b>${esc(o.orgName)}</b><div>${SFW.badge(o.verificationStatus, 'NGO ' + o.verificationStatus)}</div>` : '<span class="muted">No organization profile</span>') : '<span class="muted">Administrator</span>';
        const btn = u.role === 'admin' ? '<span class="cell-sub" title="Admin accounts cannot be changed here">Protected</span>'
          : u.status === 'suspended' ? `<button class="btn sm ok" data-set="active" data-id="${esc(u._id)}">Activate</button>` : `<button class="btn sm danger" data-set="suspended" data-id="${esc(u._id)}">Suspend</button>`;
        return `<tr><td><b>${esc(u.name)}</b>${demoBadge(u)}<div class="cell-sub">${esc(u.email)}${u.phone ? '<br>' + esc(u.phone) : ''}</div></td><td><span class="badge">${esc(u.role)}</span></td><td>${details}</td><td>${SFW.badge(u.status)}</td><td class="small">${SFW.fmtDate(u.createdAt)}<div class="cell-sub">${u.lastLoginAt ? 'Last login ' + SFW.fmtDate(u.lastLoginAt) : 'Never logged in'}</div></td><td>${btn}</td></tr>`;
      }).join('')}</tbody></table></div>${pagerHtml(st, users.length, pages)}`;
    }
    async function load() {
      SFW.loading(list);
      try { users = (await SFW.api('/admin/users' + q({ q: $('#f-q').value.trim(), role: $('#f-role').value, status: $('#f-status').value }))).users; st.page = 1; draw(); }
      catch (e) { SFW.error(list, e); }
    }
    bindPager(list, st, draw);
    $('#f-q').addEventListener('input', SFW.debounce(load, 350)); $('#f-role').addEventListener('change', load); $('#f-status').addEventListener('change', load);
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-set]'); if (!b) return;
      const u = users.find((x) => x._id === b.dataset.id); if (!u) return;
      const suspend = b.dataset.set === 'suspended';
      const msg = suspend ? `Suspend ${u.name} (${u.email})? They will no longer be able to log in.${u.role === 'donor' ? ' Their active listings will be cancelled and open pickup requests cancelled.' : ' Their organization will stop appearing as an available receiver.'}`
        : `Re-activate ${u.name} (${u.email})? They will be able to log in again.`;
      if (!(await SFW.confirm(msg, { okText: suspend ? 'Suspend user' : 'Activate user', danger: suspend }))) return;
      const r = await SFW.act(b, () => SFW.api(`/admin/users/${u._id}/status`, { method: 'POST', body: { status: b.dataset.set } }), suspend ? 'User suspended' : 'User activated');
      if (r) { Object.assign(u, { status: r.user.status }); draw(); }
    });
    await load();
  };

  /* ======================= VERIFICATION ======================= */
  SFW.pages['admin:verification'] = async (view) => {
    let orgs = [], tab = 'pending'; const st = { page: 1 };
    view.innerHTML = `<p class="muted">Review each organization's details before verifying. Only verified receivers can request donations. Rejections need a reason, which is sent to the receiver.</p>
      <div class="tabs" role="tablist" id="tabs"></div><div id="list"></div>`;
    const list = $('#list', view), tabs = $('#tabs', view);
    const count = (s) => orgs.filter((o) => o.verificationStatus === s).length;
    function draw() {
      tabs.innerHTML = [['pending', 'Pending'], ['verified', 'Verified'], ['rejected', 'Rejected']].map(([k, l]) => `<button role="tab" aria-selected="${k === tab}" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l} (${count(k)})</button>`).join('');
      const items = orgs.filter((o) => o.verificationStatus === tab);
      if (!items.length) return SFW.empty(list, `No ${tab} organizations.`, tab === 'pending' ? '✅' : '🛡️');
      const { rows, pages } = slice(items, st);
      list.innerHTML = `<div class="grid">${rows.map((o) => `<article class="card org-card"><div class="row between"><h3 style="margin:0">${esc(o.orgName)}${demoBadge(o)}</h3>${SFW.badge(o.verificationStatus)}</div>
        <dl>
          <div><dt>Type</dt><dd>${esc(o.orgType)}</dd></div><div><dt>Registration no.</dt><dd>${esc(o.registrationNumber) || '<span class="muted">not provided</span>'}</dd></div>
          <div><dt>Contact person</dt><dd>${esc(o.contactPerson || o.user?.name || '—')}</dd></div><div><dt>Account</dt><dd>${esc(o.user?.name || '—')}<br><span class="cell-sub">${esc(o.user?.email || '')} ${o.user?.phone ? '· ' + esc(o.user.phone) : ''}</span></dd></div>
          <div><dt>Location</dt><dd>${esc([o.location?.address, o.location?.city].filter(Boolean).join(', ') || '—')}</dd></div><div><dt>Capacity per pickup</dt><dd>${SFW.fmtKg(o.capacityKg)}</dd></div>
          <div><dt>Accepted categories</dt><dd>${(o.acceptedCategories || []).length ? o.acceptedCategories.map(esc).join(', ') : 'Not specified'}</dd></div><div><dt>Storage</dt><dd>${(o.storageCapabilities || []).length ? o.storageCapabilities.map(esc).join(', ') : 'Not specified'}</dd></div>
          <div><dt>Submitted</dt><dd>${SFW.fmtDate(o.createdAt)}</dd></div><div><dt>Intake</dt><dd>${o.isAvailable ? 'Open' : 'Paused by receiver'}</dd></div>
        </dl>
        ${o.description ? `<p class="small" style="margin:0"><b>About:</b> ${esc(o.description)}</p>` : ''}
        ${o.verificationNote ? `<div class="banner ${o.verificationStatus === 'rejected' ? 'bad' : 'ok'} small" style="margin:0"><b>Admin note:</b> ${esc(o.verificationNote)}${o.verifiedAt ? ` · ${SFW.fmtDate(o.verifiedAt)}` : ''}</div>` : ''}
        <div class="row" style="justify-content:flex-end">
          ${o.verificationStatus !== 'rejected' ? `<button class="btn danger" data-decide="reject" data-id="${esc(o._id)}">Reject…</button>` : ''}
          ${o.verificationStatus !== 'verified' ? `<button class="btn primary" data-decide="verify" data-id="${esc(o._id)}">${o.verificationStatus === 'rejected' ? 'Verify instead' : 'Verify'}</button>` : ''}</div></article>`).join('')}</div>${pagerHtml(st, items.length, pages)}`;
    }
    async function load() { orgs = (await SFW.api('/admin/organizations')).organizations; draw(); }
    bindPager(list, st, draw);
    tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; st.page = 1; draw(); } });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-decide]'); if (!b) return;
      const o = orgs.find((x) => x._id === b.dataset.id); if (!o) return;
      let note = '';
      if (b.dataset.decide === 'reject') {
        note = await SFW.promptText(`Reject ${o.orgName}`, { label: 'Reason for rejection (shown to the receiver)', required: true, okText: 'Reject organization', placeholder: 'e.g. Registration number could not be confirmed' });
        if (note == null) return;
      } else if (!(await SFW.confirm(`Verify ${o.orgName}? It will be able to request donations.`, { okText: 'Verify organization' }))) return;
      const r = await SFW.act(b, () => SFW.api(`/admin/organizations/${o._id}/${b.dataset.decide}`, { method: 'POST', body: note ? { note } : {} }), b.dataset.decide === 'verify' ? 'Organization verified' : 'Organization rejected');
      if (r) { await load().catch((er) => SFW.toast(er.message, 'bad')); }
    });
    await load();
  };

  /* ======================= DONATIONS ======================= */
  const PRIORITIES = ['Urgent', 'High', 'Medium', 'Low', 'Safety Hold', 'Expired', 'Closed'];
  SFW.pages['admin:donations'] = async (view) => {
    const st = { page: 1 }; let all = [];
    view.innerHTML = `<div class="inline-filters">
        ${filterField('f-q', 'Search food name', '<input id="f-q" type="search" placeholder="Search food name" autocomplete="off">')}
        ${filterField('f-status', 'Status', `<select id="f-status">${options(STATUSES, 'All statuses')}</select>`)}
        ${filterField('f-risk', 'Risk level', `<select id="f-risk">${options(['Low', 'Medium', 'High', 'Unknown'], 'All risk levels')}</select>`)}
        ${filterField('f-pri', 'Priority', `<select id="f-pri">${options(PRIORITIES, 'All priorities')}</select>`)}</div><div id="list"></div>`;
    const list = $('#list', view);
    const filtered = () => all.filter((d) => (!$('#f-risk').value || d.risk?.level === $('#f-risk').value)
      && (!$('#f-pri').value || ($('#f-pri').value === 'Urgent' ? d.priority?.urgent : d.priority?.level === $('#f-pri').value)));
    function draw() {
      const items = filtered();
      if (!items.length) return SFW.empty(list, 'No donations match these filters.', '🍱');
      const { rows, pages } = slice(items, st);
      list.innerHTML = `<div class="table-wrap"><table><caption class="hidden">Donations</caption><thead><tr><th>Food</th><th>Donor</th><th>Qty</th><th>Pickup deadline</th><th>Status</th><th>Risk / priority</th><th>Action</th></tr></thead><tbody>${rows.map((d) => `<tr>
        <td><b>${esc(d.foodName)}</b>${demoBadge(d)}<div class="cell-sub">${esc(d.category)} · ${esc(d.location?.city || '')}</div></td><td>${esc(donorName(d))}</td><td>${SFW.fmtKg(d.quantityKg)}</td>
        <td class="small">${SFW.fmtDate(d.pickupDeadline)}<div class="cell-sub">${SFW.timeLeft(d.pickupDeadline)}</div></td><td>${SFW.badge(d.status)}</td>
        <td><div class="row" style="gap:.3rem">${SFW.riskBadge(d.risk?.level)} ${SFW.priorityBadge(d.priority)}</div></td>
        <td><div class="cell-actions"><button class="btn sm" data-open="${esc(d._id)}">Details</button>${ACTIVE.includes(d.status) ? `<button class="btn sm danger" data-remove="${esc(d._id)}">Remove</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>${pagerHtml(st, items.length, pages)}`;
    }
    async function load() {
      SFW.loading(list);
      try { all = (await SFW.api('/admin/donations' + q({ q: $('#f-q').value.trim(), status: $('#f-status').value }))).donations; st.page = 1; draw(); } catch (e) { SFW.error(list, e); }
    }
    bindPager(list, st, draw);
    $('#f-q').addEventListener('input', SFW.debounce(load, 350)); $('#f-status').addEventListener('change', load);
    ['f-risk', 'f-pri'].forEach((id) => $('#' + id).addEventListener('change', () => { st.page = 1; draw(); }));
    list.addEventListener('click', async (e) => {
      const o = e.target.closest('[data-open]'), r = e.target.closest('[data-remove]');
      const d = donationLookup(all, (o || r)?.dataset[o ? 'open' : 'remove']); if (!d) return;
      let changed;
      if (o) changed = await openDonation(d);
      else {
        const reason = await SFW.promptText(`Remove listing "${d.foodName}"`, { label: 'Reason (sent to the donor and stored with the listing)', required: true, okText: 'Remove listing' });
        if (reason == null) return;
        if (reason.length < 3) return SFW.toast('Please give a reason of at least 3 characters.', 'bad');
        changed = !!(await SFW.act(r, () => SFW.api(`/admin/donations/${d._id}/remove`, { method: 'POST', body: { reason } }), 'Listing removed; donor and receivers notified'));
      }
      if (changed) await load();
    });
    await load();
  };

  /* ======================= HIGH RISK ======================= */
  SFW.pages['admin:high-risk'] = async (view) => {
    let items = [];
    view.innerHTML = `<div class="banner info small">Active donations that are urgent, high priority or predicted high-risk of going uncollected. The risk figure comes from a <b>prototype model trained on synthetic data</b>; expiry and food-safety rules always override it. Recalculate to refresh the numbers against the receivers who are currently verified and available.</div>
      <div class="row between mb"><span class="muted" id="count"></span><button class="btn primary" id="recalc-all">Recalculate all</button></div><div id="list"></div>`;
    const list = $('#list', view);
    function draw() {
      $('#count', view).textContent = `${items.length} donation${items.length === 1 ? '' : 's'} need attention`;
      if (!items.length) return SFW.empty(list, 'No urgent or high-risk active donations right now.', '🌿');
      list.innerHTML = `<div class="grid">${items.map((d) => { const p = d.priority || {}; return `<article class="card hr-card ${p.urgent ? 'urgent' : ''}">
        <div class="row between"><h3 style="margin:0">${esc(d.foodName)}${demoBadge(d)}</h3><div class="row" style="gap:.3rem">${SFW.badge(d.status)} ${SFW.priorityBadge(p)} ${SFW.riskBadge(d.risk?.level)}</div></div>
        <div class="small muted">${esc(donorName(d))} · ${esc(d.category)} · ${SFW.fmtKg(d.remainingQuantityKg ?? d.quantityKg)} · ${esc(d.location?.city || '')} · ⏰ ${SFW.timeLeft(d.pickupDeadline)}</div>
        <div class="reco ${p.urgent ? 'urgent' : ''}"><b>Recommended action:</b> ${esc(p.recommendedAction || 'Not calculated yet')}</div>
        <details class="why"><summary>Explanation (why this priority?)</summary>${p.reasons?.length ? `<ul class="small">${p.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="small muted">No explanation stored.</p>'}</details>
        <div class="row" style="justify-content:flex-end"><button class="btn sm" data-open="${esc(d._id)}">Full details</button><button class="btn sm" data-recalc="${esc(d._id)}">Recalculate</button></div></article>`; }).join('')}</div>`;
    }
    async function load() { items = (await SFW.api('/admin/high-risk')).donations; draw(); }
    list.addEventListener('click', async (e) => {
      const o = e.target.closest('[data-open]'), r = e.target.closest('[data-recalc]');
      if (o) { const d = donationLookup(items, o.dataset.open); if (d && (await openDonation(d))) await load(); }
      if (r) { const ok = await SFW.act(r, () => SFW.api(`/donations/${r.dataset.recalc}/recalculate`, { method: 'POST' }), 'Priority recalculated'); if (ok) await load(); }
    });
    $('#recalc-all', view).addEventListener('click', async (e) => {
      const b = e.currentTarget;
      await SFW.act(b, async () => { for (const d of items) await SFW.api(`/donations/${d._id}/recalculate`, { method: 'POST' }); await load(); }, 'All listed donations recalculated');
    });
    await load();
  };

  /* ======================= EXPIRED ======================= */
  SFW.pages['admin:expired'] = async (view) => {
    const st = { page: 1 }; let all = [];
    view.innerHTML = `<p class="muted">Donations whose pickup deadline passed before the food was collected. Unclaimed quantity is what was left when the deadline passed.</p>
      <div class="inline-filters">${filterField('f-q', 'Search food, donor or city', '<input id="f-q" type="search" placeholder="Search food, donor or city" autocomplete="off">')}</div><div id="list"></div>`;
    const list = $('#list', view);
    function draw() {
      const t = $('#f-q').value.trim().toLowerCase();
      const items = all.filter((d) => !t || [d.foodName, donorName(d), d.location?.city, d.category].some((x) => String(x || '').toLowerCase().includes(t)));
      if (!items.length) return SFW.empty(list, all.length ? 'No expired donations match your search.' : 'No expired donations. Nothing has gone uncollected yet.', '⌛');
      const { rows, pages } = slice(items, st);
      list.innerHTML = `<div class="table-wrap"><table><caption class="hidden">Expired donations</caption><thead><tr><th>Food</th><th>Donor</th><th>Quantity</th><th>Unclaimed</th><th>Deadline passed</th><th>Last risk / priority</th><th>Action</th></tr></thead><tbody>${rows.map((d) => `<tr>
        <td><b>${esc(d.foodName)}</b>${demoBadge(d)}<div class="cell-sub">${esc(d.category)} · ${esc(d.location?.city || '')}</div></td><td>${esc(donorName(d))}</td><td>${SFW.fmtKg(d.quantityKg)}</td><td>${SFW.fmtKg(d.unclaimedKg)}</td>
        <td class="small">${SFW.fmtDate(d.pickupDeadline)}</td><td><div class="row" style="gap:.3rem">${SFW.riskBadge(d.risk?.level)} ${SFW.priorityBadge(d.priority)}</div></td>
        <td><button class="btn sm" data-open="${esc(d._id)}">Details</button></td></tr>`).join('')}</tbody></table></div>${pagerHtml(st, items.length, pages)}`;
    }
    bindPager(list, st, draw);
    $('#f-q').addEventListener('input', SFW.debounce(() => { st.page = 1; draw(); }, 250));
    list.addEventListener('click', async (e) => { const o = e.target.closest('[data-open]'); const d = o && donationLookup(all, o.dataset.open); if (d) await openDonation(d); });
    all = (await SFW.api('/admin/expired')).donations; draw();
  };

  /* ======================= REQUESTS ======================= */
  SFW.pages['admin:requests'] = async (view) => {
    const st = { page: 1 }; let all = [];
    view.innerHTML = `<div class="inline-filters">${filterField('f-status', 'Request status', `<select id="f-status">${options(['Pending', 'Accepted', 'Rejected', 'Cancelled', 'Picked Up', 'Completed', 'Expired'], 'All statuses')}</select>`)}</div><div id="list"></div>`;
    const list = $('#list', view);
    function draw() {
      if (!all.length) return SFW.empty(list, 'No pickup requests match this filter.', '📨');
      const { rows, pages } = slice(all, st);
      list.innerHTML = `<div class="table-wrap"><table><caption class="hidden">Pickup requests</caption><thead><tr><th>Donation</th><th>Receiver</th><th>Donor</th><th>Qty requested</th><th>Proposed pickup</th><th>Status</th><th>Created</th></tr></thead><tbody>${rows.map((r) => `<tr>
        <td><b>${esc(r.donation?.foodName || 'Deleted donation')}</b>${r.isDemo ? demoBadge(r) : ''}<div class="cell-sub">${esc(r.donation?.category || '')}${r.donation?.status ? ' · listing ' + esc(r.donation.status) : ''}</div></td>
        <td>${esc(r.organization?.orgName || '—')}<div class="cell-sub">${esc(r.receiver?.name || '')}${r.receiver?.email ? ' · ' + esc(r.receiver.email) : ''}</div></td><td>${esc(r.donor?.name || '—')}</td>
        <td>${SFW.fmtKg(r.requestedQuantityKg)}</td><td class="small">${SFW.fmtDate(r.proposedPickupTime)}</td>
        <td>${SFW.badge(r.status)}${r.responseNote ? `<div class="cell-sub">${esc(r.responseNote)}</div>` : ''}</td><td class="small">${SFW.fmtDate(r.createdAt)}</td></tr>`).join('')}</tbody></table></div>${pagerHtml(st, all.length, pages)}`;
    }
    async function load() { SFW.loading(list); try { all = (await SFW.api('/admin/requests' + q({ status: $('#f-status').value }))).requests; st.page = 1; draw(); } catch (e) { SFW.error(list, e); } }
    bindPager(list, st, draw); $('#f-status').addEventListener('change', load);
    await load();
  };

  /* ======================= ANALYTICS ======================= */
  let charts = [];
  const COL = { primary: '#6d4fd0', lav: '#c9b8f5', ok: '#1f8a5b', warn: '#a76100', bad: '#c23a4b', info: '#3059c9', gray: '#9a93b3' };
  const STATUS_COL = { Available: COL.info, Requested: COL.warn, Accepted: COL.primary, 'Picked Up': COL.lav, Completed: COL.ok, Rejected: COL.bad, Cancelled: COL.gray, Expired: '#7a2433', Pending: COL.warn };
  const LEVEL_COL = { Low: COL.ok, Medium: COL.warn, High: COL.bad, Unknown: COL.gray, 'Safety Hold': COL.warn, Closed: COL.gray, Expired: COL.bad };
  const valueLabels = { id: 'valueLabels', afterDatasetsDraw(chart) {
    const { ctx } = chart; ctx.save(); ctx.fillStyle = '#1f1a33'; ctx.font = '600 11px sans-serif'; ctx.textBaseline = 'middle';
    const horiz = chart.options.indexAxis === 'y';
    chart.getDatasetMeta(0).data.forEach((bar, i) => { const v = chart.data.datasets[0].data[i]; if (horiz) { ctx.textAlign = 'left'; ctx.fillText(v, bar.x + 5, bar.y); } else { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(v, bar.x, bar.y - 3); } });
    ctx.restore(); } };
  const ordered = (obj, order) => { const keys = Object.keys(obj); const first = (order || []).filter((k) => k in obj); const rest = keys.filter((k) => !first.includes(k)).sort((a, b) => obj[b] - obj[a]); return [...first, ...rest]; };
  const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

  SFW.pages['admin:analytics'] = async (view) => {
    const a = await SFW.api('/admin/analytics');
    charts.forEach((c) => c.destroy()); charts = [];
    if (typeof Chart === 'undefined') throw new Error('Chart library failed to load');
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily; Chart.defaults.color = '#6b6485'; Chart.defaults.borderColor = '#e8e3f5';
    const datasets = []; // {section, header, rows} for CSV and fallback tables
    const defs = [
      { id: 'status', title: 'Donations by status', obj: a.byStatus, order: STATUSES, colors: STATUS_COL, label: 'Status' },
      { id: 'category', title: 'Donations by food category', obj: a.byCategory, horiz: true, label: 'Category' },
      { id: 'city', title: 'Donations by city', obj: a.byCity, horiz: true, label: 'City' },
      { id: 'risk', title: 'Risk level of active donations', obj: a.byRisk, order: ['Low', 'Medium', 'High', 'Unknown'], colors: LEVEL_COL, label: 'Risk level' },
      { id: 'priority', title: 'Priority of active donations', obj: a.byPriority, order: ['High', 'Medium', 'Low', 'Safety Hold'], colors: LEVEL_COL, label: 'Priority' },
      { id: 'reqstatus', title: 'Pickup requests by status', obj: a.requestsByStatus, order: ['Pending', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'], colors: STATUS_COL, label: 'Request status' },
    ];
    const kgRows = [['Total listed', a.totalKg], ['Completed (collected)', a.completedKg], ['Expired (uncollected)', a.expiredKg]];
    const totalDon = Object.values(a.byStatus).reduce((s, v) => s + v, 0);
    const chartCard = (id, title, extra = '') => `<section class="card chart-card" aria-labelledby="t-${id}"><h3 id="t-${id}">${esc(title)}</h3><div class="chart-box" id="box-${id}"${extra}><canvas id="cv-${id}" role="img" aria-label="${esc(title)}. Data table available below the chart."></canvas></div><details><summary>View as table</summary><div class="table-wrap" id="tb-${id}"></div></details></section>`;
    view.innerHTML = `<div class="banner warn small"><b>Read this first:</b> ${esc(a.note)} Figures reflect only data in this local database, which includes flagged demo records, and do not measure real-world food waste. Risk values are produced by a prototype model trained on synthetic data.</div>
      <div class="row between mb"><span class="muted small">Based on ${totalDon} donation records and ${Object.values(a.requestsByStatus).reduce((s, v) => s + v, 0)} pickup requests.</span><button class="btn primary" id="csv">⬇ Download CSV</button></div>
      <div class="stats mb"><div class="card"><div class="stat"><span class="v">${SFW.fmtKg(a.totalKg)}</span><span class="l">Total food listed</span></div></div>
        <div class="card"><div class="stat"><span class="v">${SFW.fmtKg(a.completedKg)}</span><span class="l">Completed (collected)</span></div></div>
        <div class="card"><div class="stat"><span class="v">${SFW.fmtKg(a.expiredKg)}</span><span class="l">Expired (uncollected)</span></div></div>
        <div class="card"><div class="stat"><span class="v">${a.completionRate == null ? 'n/a' : a.completionRate + '%'}</span><span class="l">Completion rate</span></div></div></div>
      <p class="tiny muted" style="margin-top:-.4rem">Completion rate = Completed ÷ (Completed + Expired) listings. It is “n/a” until at least one listing has closed that way; listings still active or cancelled/removed are excluded.</p>
      <div class="grid g2" id="charts">${defs.map((d) => chartCard(d.id, d.title)).join('')}${chartCard('kg', 'Food quantity (kg): listed vs collected vs expired')}${chartCard('trend', 'Donations created per day (last 14 days)')}</div>`;

    const table = (header, rows) => `<table><thead><tr><th>${esc(header[0])}</th><th>${esc(header[1])}</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</tbody></table>`;
    const bar = (id, labels, values, colors, horiz, axisTitle) => {
      const box = $('#box-' + id, view); if (horiz) box.style.height = Math.max(220, labels.length * 34 + 60) + 'px';
      const cv = $('#cv-' + id, view); Chart.getChart(cv)?.destroy();
      charts.push(new Chart(cv, { type: 'bar', data: { labels, datasets: [{ label: axisTitle, data: values, backgroundColor: colors, borderRadius: 5, maxBarThickness: 36 }] },
        options: { indexAxis: horiz ? 'y' : 'x', responsive: true, maintainAspectRatio: false, animation: false, layout: { padding: { top: 16, right: 24 } }, plugins: { legend: { display: false } },
          scales: { [horiz ? 'x' : 'y']: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: 'Number of ' + (id === 'kg' ? 'kg' : 'records') } }, [horiz ? 'y' : 'x']: { grid: { display: false } } } }, plugins: [valueLabels] }));
    };
    defs.forEach((d) => {
      const keys = ordered(d.obj, d.order); const vals = keys.map((k) => d.obj[k]);
      datasets.push({ section: d.title, header: [d.label, 'Count'], rows: keys.map((k, i) => [k, vals[i]]) });
      $('#tb-' + d.id, view).innerHTML = table([d.label, 'Count'], keys.map((k, i) => [k, vals[i]]));
      if (!keys.length) { $('#box-' + d.id, view).innerHTML = '<div class="empty"><p>No data yet.</p></div>'; return; }
      bar(d.id, keys, vals, keys.map((k) => (d.colors && d.colors[k]) || COL.primary), d.horiz, d.label);
    });
    datasets.push({ section: 'Food quantity (kg)', header: ['Measure', 'Kilograms'], rows: kgRows });
    $('#tb-kg', view).innerHTML = table(['Measure', 'Kilograms'], kgRows);
    bar('kg', kgRows.map((r) => r[0]), kgRows.map((r) => r[1]), [COL.primary, COL.ok, '#7a2433'], false, 'Kilograms');
    const days = a.perDay;
    datasets.push({ section: 'Donations created per day (last 14 days)', header: ['Date', 'Donations created'], rows: days.map((x) => [x.date, x.count]) });
    $('#tb-trend', view).innerHTML = table(['Date', 'Donations created'], days.map((x) => [x.date, x.count]));
    charts.push(new Chart($('#cv-trend', view), { type: 'line', data: { labels: days.map((x) => x.date.slice(5)), datasets: [{ label: 'Donations created', data: days.map((x) => x.count), borderColor: COL.primary, backgroundColor: 'rgba(201,184,245,.35)', fill: true, tension: 0.25, pointStyle: 'rectRot', pointRadius: 5, pointBackgroundColor: '#fff', pointBorderColor: COL.primary, pointBorderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: 'Donations created' } }, x: { title: { display: true, text: 'Date (MM-DD)' }, grid: { display: false } } } } }));
    datasets.unshift({ section: 'Summary', header: ['Measure', 'Value'], rows: [['Completion rate (%)', a.completionRate == null ? 'n/a' : a.completionRate], ['Donation records', totalDon]] });

    $('#csv', view).addEventListener('click', () => {
      const lines = ['section,label,value'];
      datasets.forEach((ds) => ds.rows.forEach((r) => lines.push([ds.section, r[0], r[1]].map(csvCell).join(','))));
      lines.push(['Note', 'Data scope', a.note].map(csvCell).join(','));
      const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `smart-food-waste-analytics-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000); SFW.toast('CSV downloaded', 'ok');
    });
  };
})();
