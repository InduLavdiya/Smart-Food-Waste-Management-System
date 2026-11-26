const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const User = require('../models/User');
const Org = require('../models/ReceiverOrganization');
const C = require('../utils/constants');
const V = require('../utils/validate');
const { HttpError, wrap } = require('../utils/httpError');
const { signToken } = require('../middleware/auth');
const { notifyMany, notify } = require('../services/notify');
const PasswordReset = require('../models/PasswordReset');
const config = require('../config');
const { sendMail, smtpConfigured } = require('../services/mailer');

function readLocation(b) {
  return { address: V.str(b.address, { max: 300, field: 'address' }), city: V.str(b.city, { max: 80, field: 'city' }),
    lat: V.num(b.lat, { min: -90, max: 90, field: 'lat' }), lng: V.num(b.lng, { min: -180, max: 180, field: 'lng' }) };
}

function readOrg(b, partial = false) {
  const o = {
    orgName: V.str(b.orgName, { min: 2, max: 150, field: 'orgName', required: !partial }),
    orgType: V.oneOf(b.orgType, C.ORG_TYPES, 'orgType', !partial),
    registrationNumber: V.str(b.registrationNumber, { max: 60, field: 'registrationNumber' }),
    contactPerson: V.str(b.contactPerson, { max: 100, field: 'contactPerson' }),
    description: V.str(b.description, { max: 600, field: 'description' }),
    capacityKg: V.num(b.capacityKg, { min: 1, max: 100000, field: 'capacityKg', required: !partial }),
    acceptedCategories: V.stringArray(b.acceptedCategories, C.FOOD_CATEGORIES, 'acceptedCategories'),
    storageCapabilities: V.stringArray(b.storageCapabilities, C.STORAGE, 'storageCapabilities'),
  };
  if (!partial && (!o.acceptedCategories || !o.acceptedCategories.length)) throw new HttpError(422, 'Select at least one accepted food category', [{ field: 'acceptedCategories', message: 'required' }]);
  Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
  return o;
}

exports.register = wrap(async (req, res) => {
  const b = req.body || {};
  const role = V.oneOf(b.role, ['donor', 'receiver'], 'role');   // admins can never self-register
  const email = V.email(b.email);
  const password = V.password(b.password);
  const name = V.str(b.name, { min: 2, max: 100, field: 'name', required: true });
  const loc = readLocation(b);
  if (!loc.city) throw new HttpError(422, 'city is required', [{ field: 'city', message: 'required' }]);
  if (await User.exists({ email })) throw new HttpError(409, 'An account with this email already exists');
  const doc = { name, email, role, phone: V.str(b.phone, { max: 20, field: 'phone' }), location: loc,
    passwordHash: await bcrypt.hash(password, 12) };
  let orgData;
  if (role === 'donor') {
    doc.donorType = V.oneOf(b.donorType, C.DONOR_TYPES, 'donorType');
    doc.businessName = V.str(b.businessName, { max: 120, field: 'businessName' });
  } else { orgData = readOrg(b); }
  const user = await User.create(doc);
  let org;
  if (role === 'receiver') {
    try { org = await Org.create({ ...orgData, user: user._id, location: loc, verificationStatus: 'pending' }); }
    catch (e) { await User.deleteOne({ _id: user._id }); throw e; }
    const admins = await User.find({ role: 'admin', status: 'active' }).select('_id');
    await notifyMany(admins.map((a) => a._id), 'org_pending', 'New NGO awaiting verification', `${org.orgName} has registered and needs verification.`, '/admin/verification.html');
  }
  res.status(201).json({ token: signToken(user), user: user.toSafeJSON(), organization: org });
});

exports.login = wrap(async (req, res) => {
  const email = V.email(req.body?.email);
  const pw = req.body?.password;
  const user = await User.findOne({ email }).select('+passwordHash');
  // same message for unknown email / wrong password to avoid account enumeration
  const ok = user && typeof pw === 'string' && await bcrypt.compare(pw, user.passwordHash);
  if (!ok) throw new HttpError(401, 'Invalid email or password');
  if (user.status !== 'active') throw new HttpError(403, 'This account has been suspended');
  user.lastLoginAt = new Date(); await user.save();
  const org = user.role === 'receiver' ? await Org.findOne({ user: user._id }) : null;
  res.json({ token: signToken(user), user: user.toSafeJSON(), organization: org });
});

exports.me = wrap(async (req, res) => {
  const org = req.user.role === 'receiver' ? await Org.findOne({ user: req.user._id }) : null;
  res.json({ user: req.user.toSafeJSON(), organization: org });
});

exports.updateMe = wrap(async (req, res) => {
  const b = req.body || {}; const u = req.user;
  if (b.name !== undefined) u.name = V.str(b.name, { min: 2, max: 100, field: 'name', required: true });
  if (b.phone !== undefined) u.phone = V.str(b.phone, { max: 20, field: 'phone' });
  if (u.role === 'donor') {
    if (b.businessName !== undefined) u.businessName = V.str(b.businessName, { max: 120, field: 'businessName' });
    if (b.donorType !== undefined) u.donorType = V.oneOf(b.donorType, C.DONOR_TYPES, 'donorType');
  }
  if (b.address !== undefined || b.city !== undefined || b.lat !== undefined || b.lng !== undefined) {
    u.location = { ...u.location?.toObject?.(), ...Object.fromEntries(Object.entries(readLocation({ ...u.location?.toObject?.(), ...b })).filter(([, v]) => v !== undefined)) };
  }
  await u.save();
  res.json({ user: u.toSafeJSON() });
});

exports.changePassword = wrap(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!(await bcrypt.compare(String(req.body?.currentPassword || ''), user.passwordHash))) throw new HttpError(401, 'Current password is incorrect');
  user.passwordHash = await bcrypt.hash(V.password(req.body?.newPassword), 12);
  await user.save();
  res.json({ message: 'Password updated' });
});

/* ---------------- forgot password (e-mail OTP) ---------------- */
const hashOtp = (userId, otp) => crypto.createHmac('sha256', config.jwtSecret).update(`${userId}:${otp}`).digest('hex');
const sameHash = (a, b) => { const x = Buffer.from(a, 'hex'), y = Buffer.from(b, 'hex'); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const GENERIC_SENT = `If an account exists for this email, a 6-digit OTP has been sent. It is valid for ${config.otp.ttlMinutes} minutes.`;

exports.forgotPassword = wrap(async (req, res) => {
  const email = V.email(req.body?.email);
  const out = { message: GENERIC_SENT, resendAfterSec: config.otp.resendSeconds };   // identical whether or not the account exists
  const user = await User.findOne({ email });
  if (user && user.status === 'active') {
    const existing = await PasswordReset.findOne({ user: user._id });
    if (existing && Date.now() - existing.sentAt.getTime() < config.otp.resendSeconds * 1000) return res.json(out);   // resend cool-down
    const otp = String(crypto.randomInt(100000, 1000000));
    await PasswordReset.findOneAndUpdate({ user: user._id },
      { otpHash: hashOtp(user._id, otp), expiresAt: new Date(Date.now() + config.otp.ttlMinutes * 60000), attempts: 0, sentAt: new Date() },
      { upsert: true, setDefaultsOnInsert: true });
    const text = `Hello ${user.name},\n\nYour Smart Food Waste password-reset OTP is: ${otp}\n\nIt is valid for ${config.otp.ttlMinutes} minutes. If you did not request this, ignore this e-mail; your password will not change.`;
    const html = `<p>Hello ${String(user.name).replace(/[<>&"]/g, '')},</p><p>Your Smart Food Waste password-reset OTP is:</p><p style="font-size:28px;letter-spacing:6px;font-weight:700">${otp}</p><p>It is valid for ${config.otp.ttlMinutes} minutes. If you did not request this, ignore this e-mail; your password will not change.</p>`;
    try {
      const r = await sendMail({ to: user.email, subject: 'Your Smart Food Waste password-reset OTP', text, html });
      if (!r.delivered && config.otp.devMode) { out.devOtp = otp; out.devNote = 'Local demo mode: SMTP is not configured, so the OTP is shown here instead of being e-mailed.'; }
    } catch (e) {
      console.error('[forgot-password] could not send e-mail:', e.message);
      if (config.otp.devMode && !smtpConfigured()) out.devOtp = otp;
    }
  }
  res.json(out);
});

exports.resetPassword = wrap(async (req, res) => {
  const email = V.email(req.body?.email);
  const otp = String(req.body?.otp ?? '').trim();
  const newPassword = V.password(req.body?.newPassword);
  if (!/^\d{6}$/.test(otp)) throw new HttpError(422, 'Enter the 6-digit OTP', [{ field: 'otp', message: 'must be 6 digits' }]);
  const bad = new HttpError(400, 'The OTP is incorrect or has expired. Request a new one.');
  const user = await User.findOne({ email }).select('+passwordHash');
  const rec = user && await PasswordReset.findOne({ user: user._id });
  if (!user || !rec || user.status !== 'active' || rec.expiresAt < new Date()) throw bad;
  if (rec.attempts >= config.otp.maxAttempts) { await rec.deleteOne(); throw new HttpError(429, 'Too many incorrect attempts. Request a new OTP.'); }
  if (!sameHash(rec.otpHash, hashOtp(user._id, otp))) {
    rec.attempts += 1; await rec.save();
    throw new HttpError(400, `The OTP is incorrect. ${Math.max(config.otp.maxAttempts - rec.attempts, 0)} attempt(s) left.`);
  }
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordChangedAt = new Date();
  await user.save();
  await rec.deleteOne();                                  // an OTP can be used only once
  await notify(user._id, 'password_reset', 'Password changed', 'Your password was reset using an e-mail OTP. If this was not you, contact the administrator.', '/login.html').catch(() => {});
  res.json({ message: 'Password reset successfully. You can now log in with your new password.' });
});

exports.readOrg = readOrg; exports.readLocation = readLocation;
