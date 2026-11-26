/* Donor pages. Registers SFW.pages['donor:*'] renderers. No inline handlers (CSP). */
(function () {
  const { esc, $, $$ } = SFW;
  const api = SFW.api;
  const meta = (() => { let p; return () => (p = p || api('/meta')); })();
  const opts = (list, sel, all) => (all !== undefined ? `<option value="">${esc(all)}</option>` : '') + list.map((x) => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const rname = (r) => r.organization?.orgName || r.receiver?.name || '—';
  const LIVE = ['Available', 'Requested', 'Accepted'];

  /* ---------- pickup-request card ---------- */
  function contactBlock(r) {
    if (!['Accepted', 'Picked Up', 'Completed'].includes(r.status)) return '<div class="small muted">Receiver contact details are shown once you accept the request.</div>';
    const rc = r.receiver || {};
    const bits = [rc.phone && `📞 <a href="tel:${esc(rc.phone)}">${esc(rc.phone)}</a>`, rc.email && `✉️ <a href="mailto:${esc(rc.email)}">${esc(rc.email)}</a>`].filter(Boolean);
    return `<div class="req-contact small"><b>Receiver contact</b>${bits.length ? '<br>' + bits.join(' &nbsp; ') : '<br><span class="muted">No contact on file.</span>'}</div>`;
  }
  function requestCard(r, { actions = true } = {}) {
    const d = r.donation || {}; const o = r.organization || {};
    const btn = [];
    if (actions && r.status === 'Pending') btn.push(`<button class="btn sm primary" data-act="accept" data-id="${esc(r._id)}">Accept</button><button class="btn sm danger" data-act="reject" data-id="${esc(r._id)}">Reject</button>`);
    if (actions && r.status === 'Picked Up') btn.push(`<button class="btn sm ok" data-act="complete" data-id="${esc(r._id)}">Confirm collection complete</button>`);
    return `<article class="req-card card" data-rid="${esc(r._id)}">
      <div class="row between"><h3 style="margin:0">${d._id ? `<a href="donation.html?id=${esc(d._id)}">${esc(d.foodName)}</a>` : 'Donation removed'}</h3>${SFW.badge(r.status === 'Pending' ? 'Pending' : r.status)}</div>
      <div class="meta"><span>🏢 ${esc(rname(r))}${o.orgType ? ' (' + esc(o.orgType) + ')' : ''}</span><span>📦 ${SFW.fmtKg(r.requestedQuantityKg)} requested of ${SFW.fmtKg(d.quantityKg)}</span>
        ${o.capacityKg ? `<span>🏗️ Capacity ${SFW.fmtKg(o.capacityKg)}</span>` : ''}${d.pickupDeadline ? `<span>⏰ Deadline ${SFW.fmtDate(d.pickupDeadline)}</span>` : ''}<span>🗓️ ${SFW.fmtDate(r.createdAt)}</span>
        ${r.proposedPickupTime ? `<span>🚚 Proposed ${SFW.fmtDate(r.proposedPickupTime)}</span>` : ''}</div>
      ${r.message ? `<div class="small"><b>Receiver message:</b> ${esc(r.message)}</div>` : ''}
      ${r.responseNote ? `<div class="small"><b>Your note:</b> ${esc(r.responseNote)}</div>` : ''}
      ${contactBlock(r)}
      ${btn.length ? `<div class="row">${btn.join('')}</div>` : ''}</article>`;
  }
  function bindRequestActions(root, reload) {
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const id = b.dataset.id; const act = b.dataset.act;
      if (act === 'accept') {
        const note = await SFW.promptText('Accept this request', { label: 'Note to receiver (optional)', okText: 'Accept request', placeholder: 'Pickup instructions, entrance, contact person' });
        if (note === null) return;
        const r = await SFW.act(b, () => api(`/requests/${id}/accept`, { method: 'POST', body: { note } }), 'Request accepted. Receiver contact details are now visible.');
        if (r) reload();
      } else if (act === 'reject') {
        const note = await SFW.promptText('Reject this request', { label: 'Reason (optional, shared with receiver)', okText: 'Reject request' });
        if (note === null) return;
        const r = await SFW.act(b, () => api(`/requests/${id}/reject`, { method: 'POST', body: { note } }), 'Request rejected');
        if (r) reload();
      } else if (act === 'complete') {
        if (!(await SFW.confirm('Confirm that the receiver has collected the food and the donation is complete?', { okText: 'Mark completed' }))) return;
        const r = await SFW.act(b, () => api(`/requests/${id}/complete`, { method: 'POST' }), 'Marked as completed');
        if (r) reload();
      }
    });
  }

  /* =========================================================
     DASHBOARD
     ========================================================= */
  SFW.pages['donor:dashboard'] = async (view) => {
    const [{ donations }, { requests }] = await Promise.all([api('/donations/mine'), api('/requests/incoming')]);
    const live = donations.filter((d) => LIVE.includes(d.status));
    const urgent = live.filter((d) => d.priority?.urgent);
    const done = donations.filter((d) => d.status === 'Completed');
    const pending = requests.filter((r) => r.status === 'Pending');
    view.innerHTML = `
      <div class="grid g4 mb">
        <div class="card stat"><span class="v">${live.length}</span><span class="l">Active donations</span></div>
        <div class="card stat"><span class="v">${pending.length}</span><span class="l">Pending pickup requests</span></div>
        <div class="card stat"><span class="v">${urgent.length}</span><span class="l">Urgent donations</span></div>
        <div class="card stat"><span class="v">${done.length}</span><span class="l">Completed donations</span></div>
      </div>
      ${pending.length ? `<div class="banner warn">📨 You have <b>${pending.length}</b> pickup request${pending.length > 1 ? 's' : ''} waiting. <a href="requests.html">Review now</a></div>` : ''}
      <div class="row between"><h2>Active donations</h2><a class="btn primary" href="create.html">➕ New donation</a></div>
      <div id="live" class="mb"></div>
      <div class="row between"><h2>Pending requests</h2><a class="small" href="requests.html">All requests →</a></div>
      <div id="pend"></div>
      <p class="small muted mt">Risk and priority labels are produced by a prototype ML model trained on synthetic data plus configurable rules. They are decision support only.</p>`;
    const L = $('#live', view), P = $('#pend', view);
    if (live.length) L.innerHTML = `<div class="dcards">${live.slice(0, 6).map((d) => SFW.donationCard(d, { href: `donation.html?id=${esc(d._id)}`, actions: `<a class="btn sm primary" href="donation.html?id=${esc(d._id)}">Details</a>${d.pendingRequests ? `<span class="badge warn">${d.pendingRequests} pending</span>` : ''}` })).join('')}</div>`;
    else SFW.empty(L, 'No active donations. Create one to get started.', '🍱');
    if (pending.length) { P.innerHTML = pending.slice(0, 3).map((r) => requestCard(r)).join('<div style="height:.8rem"></div>'); bindRequestActions(P, () => SFW.pages['donor:dashboard'](view)); } else SFW.empty(P, 'No pending requests.', '📭');
  };

  /* =========================================================
     CREATE / EDIT DONATION
     ========================================================= */
  SFW.pages['donor:create'] = async (view) => {
    const editId = SFW.qs('edit');
    const [m, me] = await Promise.all([meta(), api('/auth/me')]);
    let d = null;
    if (editId) { d = (await api('/donations/' + encodeURIComponent(editId))).donation; if (!['Available', 'Requested'].includes(d.status)) { SFW.empty(view, `A donation that is ${d.status} can no longer be edited.`, '🔒'); return; } }
    const loc = d?.location || me.user.location || {};
    const dl = d ? SFW.toLocalInput(d.pickupDeadline) : SFW.toLocalInput(Date.now() + 3 * 3.6e6);
    const v = (x) => esc(x ?? '');
    view.innerHTML = `
      <p class="small"><a href="donations.html">← My Donations</a></p>
      <form class="card" id="df" novalidate>
        <h3>${d ? 'Edit donation' : 'Create a food donation'}</h3>
        <p class="small muted">Only list food that is safe, edible and fit to eat. When you save, the system estimates how likely this donation is to go uncollected and recommends next actions.</p>
        <div class="grid g2">
          <div class="field"><label for="f-name">Food name *</label><input id="f-name" name="foodName" maxlength="120" value="${v(d?.foodName)}"><div class="err" data-for="foodName"></div></div>
          <div class="field"><label for="f-cat">Category *</label><select id="f-cat" name="category">${opts(m.categories, d?.category, 'Select category')}</select><div class="err" data-for="category"></div></div>
          <div class="field"><label for="f-qty">Quantity (kg) *</label><input id="f-qty" name="quantityKg" type="number" min="0.5" max="5000" step="0.1" value="${v(d?.quantityKg)}"><div class="err" data-for="quantityKg"></div></div>
          <div class="field"><label for="f-store">Storage condition *</label><select id="f-store" name="storageCondition">${opts(m.storage, d?.storageCondition, 'Select storage')}</select><div class="err" data-for="storageCondition"></div></div>
          <div class="field"><label for="f-per">Perishable? *</label><select id="f-per" name="perishable"><option value="">Select</option><option value="true" ${d && d.perishable ? 'selected' : ''}>Yes</option><option value="false" ${d && !d.perishable ? 'selected' : ''}>No</option></select><div class="err" data-for="perishable"></div></div>
          <div class="field"><label for="f-prep">Prepared / packed at (optional)</label><input id="f-prep" name="preparedAt" type="datetime-local" max="${SFW.toLocalInput(Date.now())}" value="${d?.preparedAt ? SFW.toLocalInput(d.preparedAt) : ''}"><div class="err" data-for="preparedAt"></div></div>
          <div class="field"><label for="f-from">Available from</label><input id="f-from" name="availableFrom" type="datetime-local" value="${SFW.toLocalInput(d?.availableFrom || Date.now())}"><div class="err" data-for="availableFrom"></div></div>
          <div class="field"><label for="f-dl">Pickup deadline *</label><input id="f-dl" name="pickupDeadline" type="datetime-local" value="${dl}"><div class="hint">Must be in the future and within 72 hours.</div><div class="err" data-for="pickupDeadline"></div></div>
        </div>
        <div class="field"><label for="f-ing">Ingredients</label><textarea id="f-ing" name="ingredients" maxlength="600">${v(d?.ingredients)}</textarea><div class="err" data-for="ingredients"></div></div>
        <div class="grid g2">
          <div class="field"><label for="f-all">Allergen information</label><select id="f-all" name="allergenInfo">${opts(m.allergens, d?.allergenInfo || 'None specified')}</select><div class="err" data-for="allergenInfo"></div></div>
          <div class="field"><label for="f-alln">Allergen notes</label><input id="f-alln" name="allergenNotes" maxlength="300" value="${v(d?.allergenNotes)}"><div class="err" data-for="allergenNotes"></div></div>
        </div>
        <div class="field"><label for="f-addr">Pickup address *</label><input id="f-addr" name="address" maxlength="300" value="${v(loc.address)}"><div class="err" data-for="address"></div></div>
        <div class="grid g3">
          <div class="field"><label for="f-city">City *</label><input id="f-city" name="city" list="cities" maxlength="80" value="${v(loc.city)}"><datalist id="cities">${m.cities.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><div class="err" data-for="city"></div></div>
          <div class="field"><label for="f-lat">Latitude (optional)</label><input id="f-lat" name="lat" type="number" step="any" value="${v(loc.lat)}"><div class="err" data-for="lat"></div></div>
          <div class="field"><label for="f-lng">Longitude (optional)</label><input id="f-lng" name="lng" type="number" step="any" value="${v(loc.lng)}"><div class="err" data-for="lng"></div></div>
        </div>
        <div class="row mb"><button type="button" class="btn sm" id="geo">📍 Use my current location</button><span class="tiny muted">Optional. Without coordinates, distance is estimated from the city centre.</span></div>
        <div class="field"><label for="f-img">Photos (up to 3; JPEG, PNG or WebP)</label><input id="f-img" name="images" type="file" accept="image/jpeg,image/png,image/webp" multiple><div class="thumbs mt" id="prev">${(d?.images || []).map((u) => `<img src="${esc(SFW.imgUrl(u))}" alt="Existing photo">`).join('')}</div><div class="err" data-for="images"></div></div>
        <div class="row"><button class="btn primary lg" type="submit">${d ? 'Save changes' : 'Create donation'}</button><a class="btn lg" href="donations.html">Cancel</a></div>
      </form>`;
    const f = $('#df', view);
    $('#f-img', f).addEventListener('change', (e) => {
      const files = [...e.target.files]; const prev = $('#prev', f);
      if (files.length > 3) { SFW.toast('Choose at most 3 photos', 'bad'); e.target.value = ''; return; }
      if (files.some((x) => x.size > 2 * 1024 * 1024)) { SFW.toast('Each photo must be 2 MB or smaller', 'bad'); e.target.value = ''; return; }
      prev.innerHTML = files.map((x) => `<img alt="Selected photo preview" src="${URL.createObjectURL(x)}">`).join('');
    });
    $('#geo', f).addEventListener('click', () => {
      if (!navigator.geolocation) { SFW.toast('Geolocation is not supported by this browser', 'bad'); return; }
      navigator.geolocation.getCurrentPosition((p) => { f.lat.value = p.coords.latitude.toFixed(5); f.lng.value = p.coords.longitude.toFixed(5); SFW.toast('Location filled in', 'ok'); }, () => SFW.toast('Could not get your location. Enter the city instead.', 'bad'));
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); SFW.fieldErrors(f, { details: [] });
      const fd = new FormData();
      const iso = (x) => (x ? new Date(x).toISOString() : '');
      const put = (k, val) => { if (val !== '' && val !== undefined && val !== null) fd.append(k, val); };
      ['foodName', 'category', 'quantityKg', 'storageCondition', 'perishable', 'ingredients', 'allergenInfo', 'allergenNotes', 'address', 'city', 'lat', 'lng'].forEach((k) => put(k, f[k].value.trim()));
      ['availableFrom', 'pickupDeadline', 'preparedAt'].forEach((k) => put(k, iso(f[k].value)));
      [...f.images.files].forEach((x) => fd.append('images', x));
      const r = await SFW.act(f.querySelector('button[type=submit]'), async () => {
        try { return await api(d ? `/donations/${d._id}` : '/donations', { method: d ? 'PUT' : 'POST', form: fd }); } catch (err) { SFW.fieldErrors(f, err); throw err; }
      }, d ? 'Donation updated and priority recalculated' : 'Donation created');
      if (r) setTimeout(() => { location.href = `donation.html?id=${r.donation._id}`; }, 700);
    });
  };

  /* =========================================================
     MY DONATIONS
     ========================================================= */
  SFW.pages['donor:donations'] = async (view) => {
    const m = await meta();
    view.innerHTML = `<div class="inline-filters"><input id="q" type="search" placeholder="Search by food name" aria-label="Search"><select id="st" aria-label="Status">${opts(['Available', 'Requested', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'], '', 'All statuses')}</select>
      <select id="ct" aria-label="Category">${opts(m.categories, '', 'All categories')}</select><a class="btn primary" href="create.html" style="flex:0 0 auto">➕ New donation</a></div>
      <div id="count" class="small muted mb" aria-live="polite"></div><div id="list"></div>`;
    const list = $('#list', view); let all = [];
    const draw = () => {
      const q = $('#q', view).value.trim().toLowerCase(), st = $('#st', view).value, ct = $('#ct', view).value;
      const rows = all.filter((d) => (!st || d.status === st) && (!ct || d.category === ct) && (!q || d.foodName.toLowerCase().includes(q)));
      $('#count', view).textContent = `${rows.length} of ${all.length} donation${all.length === 1 ? '' : 's'}`;
      if (!rows.length) { SFW.empty(list, all.length ? 'No donations match these filters.' : 'You have not created any donations yet.', '🍱'); return; }
      list.innerHTML = `<div class="dcards">${rows.map((d) => SFW.donationCard(d, { href: `donation.html?id=${esc(d._id)}`, actions: `<a class="btn sm primary" href="donation.html?id=${esc(d._id)}">Details</a>${d.pendingRequests ? `<span class="badge warn">${d.pendingRequests} pending request${d.pendingRequests > 1 ? 's' : ''}</span>` : ''}` })).join('')}</div>`;
    };
    SFW.loading(list);
    all = (await api('/donations/mine')).donations; draw();
    $('#q', view).addEventListener('input', SFW.debounce(draw, 150)); $('#st', view).addEventListener('change', draw); $('#ct', view).addEventListener('change', draw);
  };

  /* =========================================================
     DONATION DETAILS
     ========================================================= */
  SFW.pages['donor:donation'] = async (view) => {
    const id = SFW.qs('id');
    if (!id) { SFW.empty(view, 'No donation selected. Open one from My Donations.'); return; }
    const [{ donation: d }, { requests }] = await Promise.all([api('/donations/' + encodeURIComponent(id)), api(`/donations/${encodeURIComponent(id)}/requests`)]);
    document.title = `${d.foodName} · Smart Food Waste`;
    const live = LIVE.includes(d.status);
    const editable = ['Available', 'Requested'].includes(d.status) && !requests.some((r) => ['Accepted', 'Picked Up', 'Completed'].includes(r.status));
    const imgs = (d.images || []).map((u) => `<a href="${esc(SFW.imgUrl(u))}" target="_blank" rel="noopener"><img src="${esc(SFW.imgUrl(u))}" alt="Photo of ${esc(d.foodName)}" loading="lazy"></a>`).join('');
    view.innerHTML = `
      <p class="small"><a href="donations.html">← My Donations</a></p>
      <div class="detail"><div class="stack">
        <div class="card">
          <div class="row between"><h2 style="margin:0">${esc(d.foodName)}</h2>${SFW.badge(d.status)}</div>
          ${SFW.stepper(d.status)}
          ${d.statusReason && ['Cancelled', 'Rejected', 'Expired'].includes(d.status) ? `<div class="banner warn small">${esc(d.statusReason)}</div>` : ''}
          ${d.status === 'Expired' && d.unclaimedKg ? `<div class="banner warn small">${SFW.fmtKg(d.unclaimedKg)} was not collected before the deadline.</div>` : ''}
          ${imgs ? `<div class="gallery mb">${imgs}</div>` : ''}
          <div class="grid g2 facts">
            <div><span>Total quantity</span><b>${SFW.fmtKg(d.quantityKg)}</b></div><div><span>Not yet allocated</span><b>${SFW.fmtKg(d.remainingQuantityKg)}</b></div>
            <div><span>Category</span><b>${esc(d.category)}</b></div><div><span>Storage</span><b>${esc(d.storageCondition)} · ${d.perishable ? 'Perishable' : 'Non-perishable'}</b></div>
            <div><span>Available from</span><b>${SFW.fmtDate(d.availableFrom)}</b></div><div><span>Pickup deadline</span><b>${SFW.fmtDate(d.pickupDeadline)} (${SFW.timeLeft(d.pickupDeadline)})</b></div>
            <div><span>Location</span><b>${esc(d.location?.address)}, ${esc(d.location?.city)}</b></div><div><span>Allergens</span><b>${esc(d.allergenInfo)}${d.allergenNotes ? ' · ' + esc(d.allergenNotes) : ''}</b></div>
            ${d.ingredients ? `<div style="grid-column:1/-1"><span>Ingredients</span><b>${esc(d.ingredients)}</b></div>` : ''}
          </div>
          <div class="row mt">${editable ? `<a class="btn" href="create.html?edit=${esc(d._id)}">✏️ Edit</a>` : ''}${live ? '<button class="btn" id="recalc">🔄 Recalculate priority</button><button class="btn danger" id="cancel">Cancel donation</button>' : ''}</div>
        </div>
        <div class="card"><h3>Pickup requests (${requests.length})</h3><div id="reqs"></div></div>
      </div>
      <aside class="card"><h3>Collection risk &amp; recommended action</h3>${SFW.priorityPanel(d)}</aside></div>`;
    const R = $('#reqs', view);
    const reload = () => SFW.pages['donor:donation'](view);
    if (requests.length) {
      R.innerHTML = requests.map((r) => requestCard({ ...r, donation: { _id: d._id, foodName: d.foodName, quantityKg: d.quantityKg, pickupDeadline: d.pickupDeadline }, donor: undefined })).join('<div style="height:.8rem"></div>');
      bindRequestActions(R, reload);
    } else SFW.empty(R, live ? 'No requests yet. Verified receivers can see this donation.' : 'No requests were made.', '📭');
    $('#recalc', view)?.addEventListener('click', async (e) => { const r = await SFW.act(e.currentTarget, () => api(`/donations/${d._id}/recalculate`, { method: 'POST' }), 'Priority recalculated with the latest receivers and time remaining'); if (r) reload(); });
    $('#cancel', view)?.addEventListener('click', async (e) => {
      const reason = await SFW.promptText('Cancel this donation', { label: 'Reason (optional)', okText: 'Cancel donation' }); if (reason === null) return;
      const r = await SFW.act(e.currentTarget, () => api(`/donations/${d._id}/cancel`, { method: 'POST', body: { reason } }), 'Donation cancelled'); if (r) reload();
    });
  };

  /* =========================================================
     PICKUP REQUESTS
     ========================================================= */
  SFW.pages['donor:requests'] = async (view) => {
    const STAT = ['Pending', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'];
    view.innerHTML = `<div class="row between mb"><div style="min-width:220px"><label for="rs">Filter by status</label><select id="rs">${opts(STAT, SFW.qs('status') || 'Pending', 'All statuses')}</select></div></div>
      <div id="count" class="small muted mb" aria-live="polite"></div><div id="list" class="stack"></div>`;
    const list = $('#list', view);
    async function load() {
      SFW.loading(list); const s = $('#rs', view).value;
      try {
        const r = (await api('/requests/incoming' + (s ? '?status=' + encodeURIComponent(s) : ''))).requests;
        $('#count', view).textContent = `${r.length} request${r.length === 1 ? '' : 's'}`;
        if (!r.length) { SFW.empty(list, s ? `No ${s} requests.` : 'No pickup requests yet.', '📭'); return; }
        list.innerHTML = r.map((x) => requestCard(x)).join('');
      } catch (e) { SFW.error(list, e); }
    }
    $('#rs', view).addEventListener('change', load);
    bindRequestActions(view, load);
    load();
  };

  /* =========================================================
     PROFILE
     ========================================================= */
  SFW.pages['donor:profile'] = async (view) => {
    const [{ user }, m] = await Promise.all([api('/auth/me'), meta()]);
    const loc = user.location || {};
    view.innerHTML = `<div class="grid g2">
      <form class="card" id="uf" novalidate><h3>Profile</h3>
        <div class="field"><label for="u-name">Your name *</label><input id="u-name" name="name" value="${esc(user.name)}" maxlength="100"><div class="err" data-for="name"></div></div>
        <div class="field"><label for="u-email">Email</label><input id="u-email" value="${esc(user.email)}" disabled><div class="hint">Email cannot be changed.</div></div>
        <div class="field"><label for="u-phone">Phone</label><input id="u-phone" name="phone" value="${esc(user.phone || '')}" maxlength="20" inputmode="tel"><div class="err" data-for="phone"></div></div>
        <div class="grid g2"><div class="field"><label for="u-type">Donor type</label><select id="u-type" name="donorType">${opts(m.donorTypes, user.donorType)}</select></div>
          <div class="field"><label for="u-biz">Business name</label><input id="u-biz" name="businessName" value="${esc(user.businessName || '')}" maxlength="120"></div></div>
        <div class="field"><label for="u-addr">Default address</label><input id="u-addr" name="address" value="${esc(loc.address || '')}" maxlength="300"><div class="err" data-for="address"></div></div>
        <div class="field"><label for="u-city">City</label><input id="u-city" name="city" list="cities" value="${esc(loc.city || '')}" maxlength="80"><datalist id="cities">${m.cities.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><div class="err" data-for="city"></div></div>
        <button class="btn primary" type="submit">Save profile</button></form>
      <form class="card" id="pf" novalidate><h3>Change password</h3>
        <div class="field"><label for="p-cur">Current password</label><input id="p-cur" name="currentPassword" type="password" autocomplete="current-password"></div>
        <div class="field"><label for="p-new">New password</label><input id="p-new" name="newPassword" type="password" autocomplete="new-password"><div class="hint">8-72 characters with at least one letter and one number.</div><div class="err" data-for="password"></div></div>
        <div class="field"><label for="p-new2">Confirm new password</label><input id="p-new2" name="confirm" type="password" autocomplete="new-password"><div class="err" id="p-conf"></div></div>
        <button class="btn" type="submit">Update password</button></form></div>`;
    $('#uf', view).addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; const v = (n) => f[n].value.trim();
      const r = await SFW.act(f.querySelector('button'), async () => {
        try { return await api('/auth/me', { method: 'PUT', body: { name: v('name'), phone: v('phone') || undefined, donorType: f.donorType.value, businessName: v('businessName') || undefined, address: v('address') || undefined, city: v('city') || undefined } }); } catch (err) { SFW.fieldErrors(f, err); throw err; }
      }, 'Profile saved');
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
  };
})();
