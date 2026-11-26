/* Public pages: shared nav/footer, login and register logic. No inline scripts (CSP). */
(function () {
  const { esc, $, $$ } = SFW;
  const page = document.body.dataset.pub;
  const R = ''; // public pages live at the site root; use root-absolute links so 404.html works from any path
  const user = SFW.user();
  const loggedIn = !!(SFW.token() && user);

  /* ---------- nav + footer ---------- */
  const here = location.pathname.split('/').pop() || 'index.html';
  const link = (href, label) => `<a href="${R}/${href}" ${here === href || (here === '' && href === 'index.html') ? 'aria-current="page" style="color:var(--primary-600)"' : ''}>${label}</a>`;
  const navEl = $('#pub-nav');
  if (navEl) {
    navEl.innerHTML = `<nav class="pub-nav" aria-label="Main"><a class="brand" href="${R}/index.html"><span class="logo">🌿</span>Smart Food Waste</a>
      <button class="btn sm menu-toggle" id="pub-toggle" aria-expanded="false" aria-controls="pub-links">Menu</button>
      <div class="links" id="pub-links">${link('index.html', 'Home')}${link('how-it-works.html', 'How it works')}${link('about.html', 'About')}
      ${loggedIn ? `<a class="btn primary sm" href="${SFW.homeFor(user.role).replace(/^(\.\.\/)?/, '/')}">Go to dashboard</a>`
        : `<a class="btn sm" href="${R}/login.html">Log in</a><a class="btn primary sm" href="${R}/register.html">Register</a>`}</div></nav>`;
    $('#pub-toggle').addEventListener('click', (e) => {
      const l = $('#pub-links'); const open = l.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', open);
    });
  }
  const footEl = $('#pub-footer');
  if (footEl) footEl.innerHTML = `<footer class="footer"><div class="cols"><div><b>Smart Food Waste Management System</b><br>Student capstone prototype. Synthetic ML data, demo accounts, no real NGO partnerships.</div>
    <div><a href="${R}/index.html">Home</a><a href="${R}/how-it-works.html">How it works</a><a href="${R}/about.html">About</a><a href="${R}/login.html">Log in</a></div></div></footer>`;

  /* ---------- home: swap CTAs when logged in ---------- */
  if (page === 'home' && loggedIn) {
    $('#hero-cta').innerHTML = `<a class="btn primary lg" href="${SFW.homeFor(user.role).replace(/^(\.\.\/)?/, '/')}">Go to dashboard</a><a class="btn lg" href="/how-it-works.html">How it works</a>`;
  }

  const alreadyBox = () => {
    const box = $('#already'); if (!box) return false;
    if (!loggedIn) return false;
    box.classList.remove('hidden');
    box.innerHTML = `<div class="banner info">You are already logged in as <b>${esc(user.name)}</b> (${esc(user.role)}).<br><a class="btn primary mt" href="${SFW.homeFor(user.role).replace(/^(\.\.\/)?/, '/')}">Go to dashboard</a>
      <button class="btn mt" type="button" id="switch-acct">Log out</button></div>`;
    $('#switch-acct').addEventListener('click', SFW.logout);
    return true;
  };

  const showFormError = (form, msg) => { const b = $('#form-error', form); b.textContent = msg; b.classList.remove('hidden'); b.scrollIntoView({ block: 'nearest' }); };
  const clearFormError = (form) => { $('#form-error', form).classList.add('hidden'); SFW.fieldErrors(form, {}); };
  // Show server error: field errors inline; general banner if nothing matched.
  const showServerError = (form, e, map = {}) => {
    const details = (e.details || []).map((d) => ({ ...d, field: map[d.field] || d.field }));
    SFW.fieldErrors(form, { details });
    const shown = details.some((d) => form.querySelector(`.err[data-for="${d.field}"]`));
    showFormError(form, shown ? 'Please fix the highlighted fields.' : e.message);
    if (shown) { const f = details.map((d) => form.querySelector(`.err[data-for="${d.field}"]`)).find(Boolean); f && f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  };
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const pwOk = (p) => p.length >= 8 && p.length <= 72 && /[A-Za-z]/.test(p) && /\d/.test(p);

  /* ---------- login ---------- */
  if (page === 'login') {
    const form = $('#login-form');
    if (alreadyBox()) form.classList.add('hidden');
    const demos = [['Donor 1', 'demo.donor1@example.local', 'Demo@12345'], ['Donor 2', 'demo.donor2@example.local', 'Demo@12345'], ['Receiver 1', 'demo.receiver1@example.local', 'Demo@12345'],
      ['Receiver 2', 'demo.receiver2@example.local', 'Demo@12345'], ['Receiver 3 (pending)', 'demo.receiver3@example.local', 'Demo@12345'], ['Admin', 'admin@example.local', 'Admin@12345']];
    $('#demo-list').innerHTML = demos.map(([l, e, p], i) => `<button type="button" class="btn sm" data-demo="${i}">${esc(l)}</button>`).join('');
    $('#demo-list').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-demo]'); if (!b) return; const d = demos[b.dataset.demo];
      form.email.value = d[1]; form.password.value = d[2]; form.password.focus();
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); clearFormError(form);
      const email = form.email.value.trim(), password = form.password.value; const details = [];
      if (!EMAIL.test(email)) details.push({ field: 'email', message: 'Enter a valid email address' });
      if (!password) details.push({ field: 'password', message: 'Enter your password' });
      if (details.length) return SFW.fieldErrors(form, { details });
      const btn = $('#login-btn');
      const r = await (async () => {
        const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
        try { return await SFW.api('/auth/login', { method: 'POST', body: { email, password } }); }
        catch (e) { showServerError(form, e); return null; }
        finally { btn.disabled = false; btn.innerHTML = html; }
      })();
      if (!r) return;
      SFW.setSession(r.token, r.user); SFW.toast('Welcome back, ' + r.user.name, 'ok');
      location.href = SFW.homeFor(r.user.role).replace(/^(\.\.\/)?/, '/');
    });
  }

  /* ---------- forgot password (e-mail OTP) ---------- */
  if (page === 'forgot') {
    const f1 = $('#fp-email-form'), f2 = $('#fp-reset-form'), done = $('#fp-done');
    let email = '', timer = null;
    const banner = (form) => form.querySelector('.banner.bad');
    const showErr = (form, e) => {
      SFW.fieldErrors(form, { details: (e.details || []).map((d) => ({ ...d, field: d.field === 'newPassword' ? 'password' : d.field })) });
      const b = banner(form); b.textContent = e.message || 'Something went wrong. Please try again.'; b.classList.remove('hidden');
    };
    const clear = (form) => { banner(form).classList.add('hidden'); SFW.fieldErrors(form, {}); };
    const busy = async (btn, fn) => { const h = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; try { return await fn(); } finally { btn.innerHTML = h; btn.disabled = false; } };
    const cooldown = (sec) => {
      const b = $('#fp-resend'); clearInterval(timer); let left = sec;
      const tick = () => { b.disabled = left > 0; b.textContent = left > 0 ? `Resend OTP in ${left}s` : 'Resend OTP'; if (left-- <= 0) clearInterval(timer); };
      tick(); timer = setInterval(tick, 1000);
    };
    async function sendOtp(btn, form) {
      clear(form);
      const r = await busy(btn, async () => { try { return await SFW.api('/auth/forgot-password', { method: 'POST', body: { email } }); } catch (e) { showErr(form, e); return null; } });
      if (!r) return false;
      f1.classList.add('hidden'); f2.classList.remove('hidden');
      $('#fp-info').textContent = r.message;
      const dev = $('#fp-dev');
      if (r.devOtp) { dev.innerHTML = `<b>Local demo mode:</b> e-mail is not configured, so your OTP is <b style="letter-spacing:3px">${esc(r.devOtp)}</b>. (When SMTP is configured, the OTP is e-mailed instead.)`; dev.classList.remove('hidden'); }
      else dev.classList.add('hidden');
      cooldown(r.resendAfterSec || 60); $('#fp-otp').focus();
      return true;
    }
    f1.addEventListener('submit', async (ev) => {
      ev.preventDefault(); email = f1.email.value.trim().toLowerCase();
      if (!EMAIL.test(email)) return SFW.fieldErrors(f1, { details: [{ field: 'email', message: 'Enter a valid email address' }] });
      await sendOtp($('#fp-send'), f1);
    });
    $('#fp-resend').addEventListener('click', async () => { if (await sendOtp($('#fp-resend'), f2)) SFW.toast('A new OTP was requested', 'ok'); });
    $('#fp-change').addEventListener('click', () => { clearInterval(timer); f2.classList.add('hidden'); f1.classList.remove('hidden'); f2.reset(); clear(f2); f1.email.focus(); });
    f2.addEventListener('submit', async (ev) => {
      ev.preventDefault(); clear(f2);
      const otp = f2.otp.value.trim(), pw = f2.newPassword.value, details = [];
      if (!/^\d{6}$/.test(otp)) details.push({ field: 'otp', message: 'Enter the 6-digit OTP' });
      if (!pwOk(pw)) details.push({ field: 'password', message: 'Use 8-72 characters with at least one letter and one number' });
      else if (pw !== f2.confirm.value) details.push({ field: 'confirm', message: 'Passwords do not match' });
      if (details.length) return SFW.fieldErrors(f2, { details });
      const r = await busy($('#fp-reset'), async () => { try { return await SFW.api('/auth/reset-password', { method: 'POST', body: { email, otp, newPassword: pw } }); } catch (e) { showErr(f2, e); return null; } });
      if (!r) return;
      clearInterval(timer); f2.classList.add('hidden'); done.classList.remove('hidden');
      SFW.toast('Password reset successfully', 'ok');
    });
  }

  /* ---------- register ---------- */
  if (page === 'register') {
    const form = $('#reg-form');
    if (alreadyBox()) form.classList.add('hidden');
    let role = 'donor';
    const setRole = (r) => {
      role = r;
      $$('.seg button').forEach((b) => { const on = b.dataset.role === r; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      $('#donor-fields').classList.toggle('hidden', r !== 'donor');
      $('#receiver-fields').classList.toggle('hidden', r !== 'receiver');
      $('#receiver-note').classList.toggle('hidden', r !== 'receiver');
    };
    $$('.seg button').forEach((b) => b.addEventListener('click', () => setRole(b.dataset.role)));
    if (new URLSearchParams(location.search).get('role') === 'receiver') setRole('receiver');
    const opts = (arr, blank) => (blank ? `<option value="">${blank}</option>` : '') + arr.map((x) => `<option>${esc(x)}</option>`).join('');
    const checks = (name, arr) => arr.map((x, i) => `<label><input type="checkbox" name="${name}" value="${esc(x)}"> ${esc(x)}</label>`).join('');
    SFW.api('/meta').then((m) => {
      $('#city').innerHTML = opts(m.cities, 'Select city…');
      $('#donorType').innerHTML = opts(m.donorTypes, 'Select type…');
      $('#orgType').innerHTML = opts(m.orgTypes, 'Select type…');
      $('#acceptedCategories').innerHTML = checks('acceptedCategories', m.categories);
      $('#storageCapabilities').innerHTML = checks('storageCapabilities', m.storage);
    }).catch((e) => showFormError(form, 'Could not load form options: ' + e.message));

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); clearFormError(form);
      const v = (n) => form.elements[n].value.trim();
      const body = { role, name: v('name'), email: v('email'), password: form.elements.password.value, phone: v('phone'), city: v('city'), address: v('address') };
      const details = [];
      if (body.name.length < 2) details.push({ field: 'name', message: 'Enter your name (at least 2 characters)' });
      if (!EMAIL.test(body.email)) details.push({ field: 'email', message: 'Enter a valid email address' });
      if (!pwOk(body.password)) details.push({ field: 'password', message: 'Use 8-72 characters with at least one letter and one number' });
      if (!body.city) details.push({ field: 'city', message: 'Select your city' });
      if (role === 'donor') { body.donorType = v('donorType'); body.businessName = v('businessName'); if (!body.donorType) details.push({ field: 'donorType', message: 'Select a donor type' }); }
      else {
        Object.assign(body, { orgName: v('orgName'), orgType: v('orgType'), registrationNumber: v('registrationNumber'), contactPerson: v('contactPerson'), description: v('description'), capacityKg: v('capacityKg') });
        body.acceptedCategories = $$('input[name=acceptedCategories]:checked', form).map((x) => x.value);
        body.storageCapabilities = $$('input[name=storageCapabilities]:checked', form).map((x) => x.value);
        if (body.orgName.length < 2) details.push({ field: 'orgName', message: 'Enter the organization name' });
        if (!body.orgType) details.push({ field: 'orgType', message: 'Select an organization type' });
        if (!(Number(body.capacityKg) >= 1 && Number(body.capacityKg) <= 100000)) details.push({ field: 'capacityKg', message: 'Enter a capacity between 1 and 100000 kg' });
        if (!body.acceptedCategories.length) details.push({ field: 'acceptedCategories', message: 'Select at least one food category' });
        body.capacityKg = Number(body.capacityKg);
      }
      // drop empty optional strings so the server treats them as absent
      Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
      if (details.length) { SFW.fieldErrors(form, { details }); showFormError(form, 'Please fix the highlighted fields.'); const f = form.querySelector(`.err[data-for="${details[0].field}"]`); f && f.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      const btn = $('#reg-btn'); const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
      try {
        const r = await SFW.api('/auth/register', { method: 'POST', body });
        SFW.setSession(r.token, r.user);
        SFW.toast(role === 'receiver' ? 'Account created. Your organization is awaiting admin verification.' : 'Account created. Welcome!', 'ok');
        setTimeout(() => { location.href = SFW.homeFor(r.user.role).replace(/^(\.\.\/)?/, '/'); }, 700);
      } catch (e) { showServerError(form, e); btn.disabled = false; btn.innerHTML = html; }
    });
  }
})();
