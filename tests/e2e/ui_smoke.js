/**
 * Browser (Playwright/Chromium) end-to-end UI test. Needs: API on :5000 (serving the frontend), ML service on :5001, DB seeded with `npm run seed:demo`.
 * Usage: node tests/e2e/ui_smoke.js [baseUrl] [screenshotDir]
 */
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:5000';
const SHOTS = process.argv[3] || null;
const PW = process.env.DEMO_PASSWORD || 'Demo@12345';
const ADMIN = { email: process.env.ADMIN_EMAIL || 'admin@example.local', pw: process.env.ADMIN_PASSWORD || 'Admin@12345' };
let fails = 0; const log = (ok, m) => { console.log((ok ? 'PASS ' : 'FAIL ') + m); if (!ok) fails++; };

async function login(browser, email, pw, vp) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1366, height: 850 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) page.errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.status() >= 500) page.errors.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.goto(BASE + '/login.html');
  await page.fill('input[name=email]', email); await page.fill('input[name=password]', pw);
  await page.click('button[type=submit]');
  await page.waitForURL(/dashboard\.html/, { timeout: 10000 });
  return page;
}
async function visit(page, role, p, name) {
  page.errors.length = 0;
  await page.goto(`${BASE}/${role}/${p}`); await page.waitForSelector('#view', { timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('#view .spinner'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
  const banner = await page.$('#view > .banner.bad');
  const txt = (await page.textContent('#view')).trim();
  const ok = !banner && txt.length > 20 && !page.errors.length;
  log(ok, `${role}/${p}${page.errors.length ? ' errors: ' + page.errors.join(' | ') : banner ? ' error banner: ' + (await banner.textContent()) : ''}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name || role + '-' + p.replace('.html', '')}.png`, fullPage: false });
}

(async () => {
  const browser = await chromium.launch();
  // ---------- public pages ----------
  const pub = await (await browser.newContext({ viewport: { width: 1366, height: 850 } })).newPage();
  const perr = []; pub.on('pageerror', (e) => perr.push(e.message));
  for (const p of ['index.html', 'about.html', 'how-it-works.html', 'login.html', 'register.html', 'forgot-password.html', '404.html']) {
    await pub.goto(`${BASE}/${p}`); await pub.waitForTimeout(300);
    log((await pub.textContent('body')).length > 100 && !perr.length, 'public ' + p); if (SHOTS) await pub.screenshot({ path: `${SHOTS}/pub-${p.replace('.html', '')}.png` });
  }
  // registration through the UI (role toggle + validation)
  await pub.goto(BASE + '/register.html');
  const stamp = Date.now();
  await pub.click('button[type=submit]'); await pub.waitForTimeout(300);
  log((await pub.$$('.err:not(:empty)')).length > 0, 'registration form shows validation errors when empty');

  // ---------- forgot password with OTP (uses OTP_DEV_MODE=true so the OTP is shown on the page when SMTP is not configured) ----------
  await pub.goto(BASE + '/login.html'); await pub.click('#forgot-link'); await pub.waitForURL(/forgot-password\.html/);
  await pub.fill('#fp-email', 'demo.donor2@example.local'); await pub.click('#fp-send');
  await pub.waitForSelector('#fp-reset-form:not(.hidden)');
  log((await pub.textContent('#fp-info')).includes('If an account exists'), 'forgot password: OTP step shown with generic message');
  const otpTxt = await pub.textContent('#fp-dev'); const otp = (otpTxt.match(/\b(\d{6})\b/) || [])[1];
  log(!!otp, 'forgot password: OTP available (dev mode shows it because SMTP is not configured)');
  await pub.fill('#fp-otp', otp === '000000' ? '111111' : '000000'); await pub.fill('#fp-new', 'NewDemo@123'); await pub.fill('#fp-conf', 'NewDemo@123'); await pub.click('#fp-reset'); await pub.waitForTimeout(700);
  log((await pub.textContent('#fp-reset-form .banner.bad')).includes('incorrect'), 'forgot password: wrong OTP is rejected with an error message');
  await pub.fill('#fp-otp', otp); await pub.fill('#fp-conf', 'Mismatch@123'); await pub.click('#fp-reset'); await pub.waitForTimeout(300);
  log((await pub.textContent('#fp-reset-form .err[data-for=confirm]')).includes('do not match'), 'forgot password: mismatched passwords are caught in the browser');
  if (SHOTS) await pub.screenshot({ path: `${SHOTS}/pub-forgot-password.png` });
  await pub.fill('#fp-conf', 'NewDemo@123'); await pub.click('#fp-reset'); await pub.waitForSelector('#fp-done:not(.hidden)');
  log(true, 'forgot password: password reset completed with the correct OTP');
  const ctxL = await browser.newContext(); const lp = await ctxL.newPage(); await lp.goto(BASE + '/login.html');
  await lp.fill('input[name=email]', 'demo.donor2@example.local'); await lp.fill('input[name=password]', 'NewDemo@123'); await lp.click('button[type=submit]');
  await lp.waitForURL(/donor\/dashboard/, { timeout: 8000 }).then(() => log(true, 'forgot password: login works with the new password'), () => log(false, 'forgot password: login with the new password failed'));
  await ctxL.close();

  // ---------- donor ----------
  const donor = await login(browser, 'demo.donor1@example.local', PW);
  for (const p of ['dashboard', 'create', 'donations', 'requests', 'profile']) await visit(donor, 'donor', p + '.html');
  // create donation via the real form
  await donor.goto(BASE + '/donor/create.html'); await donor.waitForSelector('#df');
  await donor.fill('#f-name', 'UI-test Veg Biryani'); await donor.selectOption('#f-cat', 'Biryani'); await donor.fill('#f-qty', '30');
  await donor.selectOption('#f-store', 'Refrigerated'); await donor.selectOption('#f-per', 'true');
  await donor.fill('#f-addr', 'Demo Street 1'); await donor.fill('#f-city', 'Hyderabad');
  await donor.setInputFiles('#f-img', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await donor.click('#df button[type=submit]');
  await donor.waitForURL(/donation\.html\?id=/, { timeout: 10000 });
  const did = new URL(donor.url()).searchParams.get('id');
  await donor.waitForSelector('.pp'); log((await donor.textContent('.pp')).includes('Recommended action'), 'donor created donation via UI; priority panel + recommended action shown');
  log((await donor.$$('.pp .why li')).length > 0, 'explanation reasons are listed');
  if (SHOTS) await donor.screenshot({ path: `${SHOTS}/donor-donation-detail.png`, fullPage: true });
  // validation error path
  await donor.goto(BASE + '/donor/create.html'); await donor.waitForSelector('#df'); await donor.click('#df button[type=submit]'); await donor.waitForTimeout(600);
  log((await donor.$$('.err:not(:empty)')).length > 0, 'create form shows server validation errors');

  // ---------- receiver (verified) ----------
  const rec = await login(browser, 'demo.receiver1@example.local', PW);
  for (const p of ['dashboard', 'available', 'nearby', 'requests', 'history', 'profile']) await visit(rec, 'receiver', p + '.html');
  await visit(rec, 'receiver', 'donation.html?id=' + did, 'receiver-donation-detail');
  await rec.fill('#rq-qty', '20'); await rec.fill('#rq-msg', 'UI test request');
  await rec.click('#rf button[type=submit]'); await rec.waitForTimeout(1200);
  log((await rec.textContent('#view')).includes('Your request'), 'receiver requested pickup through UI');

  // ---------- pending receiver cannot request ----------
  const pend = await login(browser, 'demo.receiver3@example.local', PW);
  await pend.goto(`${BASE}/receiver/donation.html?id=${did}`); await pend.waitForSelector('#view .card'); await pend.waitForTimeout(400);
  log((await pend.$('#blocked')) !== null && (await pend.$('#rf button[type=submit]:disabled')) !== null, 'unverified receiver: request form disabled with explanation');

  // ---------- donor accepts (the card for the request created above) ----------
  await donor.goto(BASE + '/donor/requests.html'); await donor.waitForSelector('.req-card');
  const dcard = donor.locator('.req-card', { hasText: 'UI-test Veg Biryani' });
  await dcard.locator('button[data-act=accept]').click(); await donor.waitForSelector('#m-ok'); await donor.click('#m-ok'); await donor.waitForTimeout(1200);
  await donor.selectOption('#rs', 'Accepted'); await donor.waitForTimeout(800);
  const acc = donor.locator('.req-card', { hasText: 'UI-test Veg Biryani' });
  log((await acc.count()) === 1 && (await acc.locator('a[href^="tel:"]').count()) === 1, 'donor accepted request via UI; receiver contact revealed');
  // ---------- receiver picks up + completes ----------
  await rec.goto(BASE + '/receiver/requests.html'); await rec.waitForSelector('.req-card');
  const rcard = () => rec.locator('.req-card', { hasText: 'UI-test Veg Biryani' });
  await rcard().locator('button[data-act=pickup]').click(); await rec.click('#m-ok'); await rec.waitForSelector('button[data-act=complete]');
  await rcard().locator('button[data-act=complete]').click(); await rec.click('#m-ok'); await rec.waitForTimeout(1000);
  await rec.goto(BASE + '/receiver/history.html'); await rec.waitForTimeout(800);
  log((await rec.textContent('#view')).includes('UI-test Veg Biryani'), 'receiver picked up + completed; shows in Collection History');

  // ---------- admin ----------
  const adm = await login(browser, ADMIN.email, ADMIN.pw);
  for (const p of ['dashboard', 'users', 'verification', 'donations', 'high-risk', 'expired', 'requests', 'analytics']) await visit(adm, 'admin', p + '.html');
  await adm.goto(BASE + '/admin/verification.html'); await adm.waitForTimeout(800);
  const vbtn = await adm.$('button[data-act=verify], button:has-text("Verify")');
  log(!!vbtn, 'admin sees pending NGO with a Verify button');
  if (SHOTS) await adm.screenshot({ path: `${SHOTS}/admin-verification.png` });

  // ---------- role guard ----------
  await donor.goto(BASE + '/admin/dashboard.html'); await donor.waitForURL(/donor\/dashboard/, { timeout: 5000 }).catch(() => {});
  log(/donor\/dashboard/.test(donor.url()), 'donor opening an admin page is redirected away');

  // ---------- mobile ----------
  const mob = await login(browser, 'demo.receiver1@example.local', PW, { width: 390, height: 800 });
  await visit(mob, 'receiver', 'available.html', 'mobile-receiver-available');
  const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  log(!overflow, 'mobile layout has no horizontal overflow'); await mob.click('#menu'); await mob.waitForTimeout(300);
  log(await mob.isVisible('#sidebar a[data-nav=dashboard]'), 'mobile menu opens sidebar');

  await browser.close();
  console.log(fails ? `\n${fails} UI check(s) FAILED` : '\nAll UI checks passed'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
