/**
 * Forgot-password (e-mail OTP) tests. Needs MongoDB at TEST_MONGODB_URI (default .../sfw_otp_test, DROPPED at start).
 * The ML service is not needed. The SMTP test starts a local in-process SMTP server and checks the real e-mail.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-0123456789abcdef0123456789abcdef';
process.env.AUTH_RATE_LIMIT = '10000';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const B = path.join(__dirname, '..', '..', 'backend');
const mongoose = require(B + '/node_modules/mongoose');
const bcrypt = require(B + '/node_modules/bcryptjs');
const { SMTPServer } = require(B + '/node_modules/smtp-server');
const config = require(B + '/config');
const { createApp } = require(B + '/app');
const User = require(B + '/models/User');
const PasswordReset = require(B + '/models/PasswordReset');
const mailer = require(B + '/services/mailer');

let server, base;
async function api(method, url, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' }; if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(base + '/api' + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}
const forgot = (email) => api('POST', '/auth/forgot-password', { body: { email } });
const reset = (email, otp, newPassword) => api('POST', '/auth/reset-password', { body: { email, otp, newPassword } });
const mk = async (email, extra = {}) => User.create({ name: 'Test User', email, role: 'donor', donorType: 'Restaurant', passwordHash: await bcrypt.hash('OldPass123', 4), location: { city: 'Hyderabad' }, ...extra });
const clearCooldown = (email) => User.findOne({ email }).then((u) => PasswordReset.updateOne({ user: u._id }, { sentAt: new Date(Date.now() - 120000) }));

before(async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/sfw_otp_test');
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  config.otp.devMode = true;                      // SMTP is not configured in tests -> API returns the OTP
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('forgot password with e-mail OTP', () => {
  it('gives the same generic answer for an unknown e-mail and creates nothing', async () => {
    const r = await forgot('nobody@t.local');
    assert.equal(r.status, 200); assert.match(r.data.message, /If an account exists/); assert.equal(r.data.devOtp, undefined);
    assert.equal(await PasswordReset.countDocuments(), 0);
  });
  it('rejects an invalid e-mail format with 422', async () => { assert.equal((await forgot('not-an-email')).status, 422); });

  it('full flow: OTP -> new password -> old password and old tokens stop working', async () => {
    const u = await mk('flow@t.local');
    const login = await api('POST', '/auth/login', { body: { email: 'flow@t.local', password: 'OldPass123' } });
    const oldToken = login.data.token;
    await new Promise((r) => setTimeout(r, 1100));          // JWT iat has 1-second resolution
    const f = await forgot('flow@t.local');
    assert.equal(f.status, 200); assert.match(f.data.devOtp, /^\d{6}$/); assert.equal(f.data.resendAfterSec, 60);
    const rec = await PasswordReset.findOne({ user: u._id });
    assert.ok(rec && rec.otpHash && !rec.otpHash.includes(f.data.devOtp), 'OTP must be stored hashed');
    assert.ok(rec.expiresAt > new Date() && rec.expiresAt < new Date(Date.now() + 11 * 60000));
    const weak = await reset('flow@t.local', f.data.devOtp, 'short');
    assert.equal(weak.status, 422);
    const wrong = await reset('flow@t.local', f.data.devOtp === '123456' ? '654321' : '123456', 'NewPass123');
    assert.equal(wrong.status, 400); assert.match(wrong.data.error.message, /attempt/);
    const ok = await reset('flow@t.local', f.data.devOtp, 'NewPass123');
    assert.equal(ok.status, 200);
    assert.equal(await PasswordReset.countDocuments({ user: u._id }), 0, 'OTP is single-use');
    assert.equal((await reset('flow@t.local', f.data.devOtp, 'Another123')).status, 400, 'OTP cannot be reused');
    assert.equal((await api('POST', '/auth/login', { body: { email: 'flow@t.local', password: 'OldPass123' } })).status, 401);
    const nl = await api('POST', '/auth/login', { body: { email: 'flow@t.local', password: 'NewPass123' } });
    assert.equal(nl.status, 200);
    assert.equal((await api('GET', '/auth/me', { token: oldToken })).status, 401, 'tokens issued before the reset are revoked');
    assert.equal((await api('GET', '/auth/me', { token: nl.data.token })).status, 200);
  });

  it('applies a resend cool-down (second request does not replace the OTP)', async () => {
    await mk('cool@t.local');
    const a = await forgot('cool@t.local'); assert.ok(a.data.devOtp);
    const b = await forgot('cool@t.local'); assert.equal(b.status, 200); assert.equal(b.data.devOtp, undefined);
    assert.equal((await reset('cool@t.local', a.data.devOtp, 'NewPass123')).status, 200, 'first OTP still valid');
  });

  it('locks the OTP after too many wrong attempts', async () => {
    await mk('lock@t.local');
    const a = await forgot('lock@t.local'); const bad = a.data.devOtp === '111111' ? '222222' : '111111';
    for (let i = 0; i < config.otp.maxAttempts; i++) assert.equal((await reset('lock@t.local', bad, 'NewPass123')).status, 400);
    const r = await reset('lock@t.local', a.data.devOtp, 'NewPass123');
    assert.equal(r.status, 429);                         // correct OTP no longer accepted
    assert.equal((await reset('lock@t.local', a.data.devOtp, 'NewPass123')).status, 400);
  });

  it('rejects an expired OTP', async () => {
    const u = await mk('exp@t.local');
    const a = await forgot('exp@t.local');
    await PasswordReset.updateOne({ user: u._id }, { expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await reset('exp@t.local', a.data.devOtp, 'NewPass123')).status, 400);
  });

  it('a new OTP invalidates the previous one', async () => {
    await mk('two@t.local');
    const a = await forgot('two@t.local'); await clearCooldown('two@t.local');
    const b = await forgot('two@t.local');
    assert.notEqual(a.data.devOtp, b.data.devOtp);
    assert.equal((await reset('two@t.local', a.data.devOtp, 'NewPass123')).status, 400);
    assert.equal((await reset('two@t.local', b.data.devOtp, 'NewPass123')).status, 200);
  });

  it('sends no OTP to suspended accounts and rejects non-numeric OTPs', async () => {
    await mk('sus@t.local', { status: 'suspended' });
    const r = await forgot('sus@t.local'); assert.equal(r.status, 200); assert.equal(r.data.devOtp, undefined);
    assert.equal((await reset('sus@t.local', 'abcdef', 'NewPass123')).status, 422);
  });

  it('delivers the OTP by real SMTP when configured, and then never returns it in the API response', async () => {
    const mails = [];
    const smtp = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], onData(stream, _s, cb) { let d = ''; stream.on('data', (c) => { d += c; }); stream.on('end', () => { mails.push(d); cb(); }); } });
    await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
    Object.assign(config.mail, { host: '127.0.0.1', port: smtp.server.address().port, secure: false, user: '', pass: '', from: 'Smart Food Waste <no-reply@test.local>' });
    mailer.resetTransport();
    try {
      await mk('mail@t.local');
      const f = await forgot('mail@t.local');
      assert.equal(f.status, 200); assert.equal(f.data.devOtp, undefined, 'OTP must not be in the response when e-mail was delivered');
      assert.equal(mails.length, 1);
      assert.match(mails[0], /To: mail@t\.local/); assert.match(mails[0], /Subject: Your Smart Food Waste password-reset OTP/);
      const otp = mails[0].match(/OTP is:\s*(\d{6})/)[1];
      assert.equal((await reset('mail@t.local', otp, 'EmailPass123')).status, 200);
      assert.equal((await api('POST', '/auth/login', { body: { email: 'mail@t.local', password: 'EmailPass123' } })).status, 200);
    } finally { config.mail.host = ''; mailer.resetTransport(); await new Promise((r) => smtp.close(r)); }
  });
});
