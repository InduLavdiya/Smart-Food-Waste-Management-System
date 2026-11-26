const User = require('../models/User');
const Org = require('../models/ReceiverOrganization');
const Donation = require('../models/Donation');
const PickupRequest = require('../models/PickupRequest');
const C = require('../utils/constants');
const V = require('../utils/validate');
const { HttpError, wrap } = require('../utils/httpError');
const { donationDTO } = require('./dto');
const { notify } = require('../services/notify');
const { refreshActive, refreshDonation } = require('../services/priorityService');
const { expireOverdue, ACTIVE } = require('../services/lifecycle');
const { getDefaultConfig } = require('../services/engineConfig');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DONOR = 'name businessName donorType email phone';

exports.stats = wrap(async (_req, res) => {
  await expireOverdue();
  const [users, donors, receivers, pendingOrgs, verifiedOrgs, donations, requests] = await Promise.all([
    User.countDocuments({ role: { $ne: 'admin' } }), User.countDocuments({ role: 'donor' }), User.countDocuments({ role: 'receiver' }),
    Org.countDocuments({ verificationStatus: 'pending' }), Org.countDocuments({ verificationStatus: 'verified' }),
    Donation.find().select('status quantityKg priority risk').lean(), PickupRequest.countDocuments(),
  ]);
  const by = (st) => donations.filter((d) => d.status === st).length;
  const active = donations.filter((d) => ACTIVE.includes(d.status));
  const completedKg = donations.filter((d) => d.status === 'Completed').reduce((s, d) => s + d.quantityKg, 0);
  res.json({ users, donors, receivers, pendingOrgs, verifiedOrgs, totalDonations: donations.length, requests,
    active: active.length, completed: by('Completed'), expired: by('Expired'), cancelled: by('Cancelled'), rejected: by('Rejected'),
    highRisk: active.filter((d) => d.risk?.level === 'High').length, urgent: active.filter((d) => d.priority?.urgent).length,
    completedKg: Math.round(completedKg * 10) / 10 });
});

exports.users = wrap(async (req, res) => {
  const q = {};
  if (req.query.role) q.role = V.oneOf(req.query.role, C.ROLES, 'role');
  if (req.query.status) q.status = V.oneOf(req.query.status, ['active', 'suspended'], 'status');
  if (req.query.q) { const r = { $regex: esc(String(req.query.q).slice(0, 60)), $options: 'i' }; q.$or = [{ name: r }, { email: r }]; }
  const users = await User.find(q).sort({ createdAt: -1 }).limit(300);
  const orgs = await Org.find({ user: { $in: users.map((u) => u._id) } }).select('user orgName verificationStatus').lean();
  const om = Object.fromEntries(orgs.map((o) => [String(o.user), o]));
  res.json({ users: users.map((u) => ({ ...u.toSafeJSON(), organization: om[String(u._id)] || null })) });
});

exports.setUserStatus = wrap(async (req, res) => {
  const status = V.oneOf(req.body?.status, ['active', 'suspended'], 'status');
  const u = await User.findById(V.objectId(req.params.id));
  if (!u) throw new HttpError(404, 'User not found');
  if (u.role === 'admin') throw new HttpError(403, 'Admin accounts cannot be changed here');
  u.status = status; await u.save();
  if (status === 'suspended' && u.role === 'donor') {
    const act = await Donation.find({ donor: u._id, status: { $in: ACTIVE } });
    for (const d of act) {
      await Donation.updateOne({ _id: d._id }, { $set: { status: 'Cancelled', statusReason: 'Donor account suspended by admin' } });
      await PickupRequest.updateMany({ donation: d._id, status: { $in: ['Pending', 'Accepted'] } }, { $set: { status: 'Cancelled' }, $unset: { openKey: 1 } });
      await refreshDonation(d._id);
    }
  } else { refreshActive().catch((e) => console.error(e.message)); }   // receiver availability changed
  res.json({ user: u.toSafeJSON() });
});

exports.orgs = wrap(async (req, res) => {
  const q = {};
  if (req.query.status) q.verificationStatus = V.oneOf(req.query.status, C.VERIFICATION, 'status');
  const orgs = await Org.find(q).sort({ createdAt: -1 }).limit(300).populate('user', 'name email phone status createdAt');
  res.json({ organizations: orgs });
});

exports.verifyOrg = (decision) => wrap(async (req, res) => {
  const org = await Org.findById(V.objectId(req.params.id));
  if (!org) throw new HttpError(404, 'Organization not found');
  const note = V.str(req.body?.note, { max: 500, field: 'note' });
  if (decision === 'rejected' && !note) throw new HttpError(422, 'A reason is required when rejecting an organization', [{ field: 'note', message: 'required' }]);
  org.verificationStatus = decision; org.verificationNote = note; org.verifiedBy = req.user._id; org.verifiedAt = new Date();
  await org.save();
  await notify(org.user, `org_${decision}`, decision === 'verified' ? 'Organization verified' : 'Verification rejected',
    decision === 'verified' ? 'Your organization is verified. You can now request donations.' : `Your organization was rejected. ${note}`, '/receiver/profile.html');
  refreshActive().catch((e) => console.error(e.message));
  res.json({ organization: org });
});

function donationFilter(req) {
  const q = {};
  if (req.query.status) q.status = V.oneOf(req.query.status, C.DONATION_STATUS, 'status');
  if (req.query.category) q.category = V.oneOf(req.query.category, C.FOOD_CATEGORIES, 'category');
  if (req.query.q) q.foodName = { $regex: esc(String(req.query.q).slice(0, 60)), $options: 'i' };
  return q;
}
exports.donations = wrap(async (req, res) => {
  await expireOverdue();
  const list = await Donation.find(donationFilter(req)).sort({ createdAt: -1 }).limit(300).populate('donor', DONOR);
  res.json({ donations: list.map((d) => donationDTO(d)) });
});

exports.highRisk = wrap(async (_req, res) => {
  await expireOverdue();
  const list = await Donation.find({ status: { $in: ACTIVE }, $or: [{ 'risk.level': 'High' }, { 'priority.urgent': true }, { 'priority.level': 'High' }] })
    .sort({ 'priority.urgent': -1, 'priority.score': -1 }).limit(200).populate('donor', DONOR);
  res.json({ donations: list.map((d) => donationDTO(d)) });
});

exports.expired = wrap(async (_req, res) => {
  await expireOverdue();
  const list = await Donation.find({ status: 'Expired' }).sort({ pickupDeadline: -1 }).limit(300).populate('donor', DONOR);
  res.json({ donations: list.map((d) => donationDTO(d)) });
});

exports.requests = wrap(async (req, res) => {
  await expireOverdue();
  const q = {}; if (req.query.status) q.status = V.oneOf(req.query.status, C.REQUEST_STATUS, 'status');
  const list = await PickupRequest.find(q).sort({ createdAt: -1 }).limit(300)
    .populate('donation', 'foodName category quantityKg status').populate('organization', 'orgName').populate('donor', 'name').populate('receiver', 'name email');
  res.json({ requests: list });
});

/** Remove an inappropriate / invalid listing (status -> Rejected) with a mandatory reason. */
exports.removeDonation = wrap(async (req, res) => {
  const reason = V.str(req.body?.reason, { min: 3, max: 400, field: 'reason', required: true });
  const d = await Donation.findById(V.objectId(req.params.id));
  if (!d) throw new HttpError(404, 'Donation not found');
  if (await PickupRequest.exists({ donation: d._id, status: { $in: ['Picked Up', 'Completed'] } })) throw new HttpError(409, 'Food was already collected; listing cannot be removed');
  const r = await Donation.updateOne({ _id: d._id, status: { $in: ACTIVE } }, { $set: { status: 'Rejected', statusReason: reason } });
  if (!r.modifiedCount) throw new HttpError(409, `Only active listings can be removed (currently ${d.status})`);
  const open = await PickupRequest.find({ donation: d._id, status: { $in: ['Pending', 'Accepted'] } });
  for (const pr of open) {
    await PickupRequest.updateOne({ _id: pr._id }, { $set: { status: 'Cancelled', responseNote: 'Listing removed by admin' }, $unset: { openKey: 1 } });
    await notify(pr.receiver, 'donation_removed', 'Listing removed', `"${d.foodName}" was removed by an administrator.`, '/receiver/requests.html');
  }
  await notify(d.donor, 'donation_rejected', 'Listing removed by admin', `"${d.foodName}" was removed: ${reason}`, `/donor/donation.html?id=${d._id}`);
  await refreshDonation(d._id);
  res.json({ donation: donationDTO(await Donation.findById(d._id).populate('donor', DONOR)) });
});

exports.analytics = wrap(async (_req, res) => {
  await expireOverdue();
  const [donations, requests] = await Promise.all([Donation.find().select('status category quantityKg location.city risk priority createdAt').lean(), PickupRequest.find().select('status').lean()]);
  const count = (arr, f) => arr.reduce((m, x) => { const k = f(x) || 'Unknown'; m[k] = (m[k] || 0) + 1; return m; }, {});
  const days = []; for (let i = 13; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push(d); }
  const perDay = days.map((d) => ({ date: d.toISOString().slice(0, 10), count: donations.filter((x) => { const c = new Date(x.createdAt); c.setHours(0, 0, 0, 0); return c.getTime() === d.getTime(); }).length }));
  const closed = donations.filter((d) => ['Completed', 'Expired'].includes(d.status));
  res.json({
    byStatus: count(donations, (d) => d.status), byCategory: count(donations, (d) => d.category), byCity: count(donations, (d) => d.location?.city),
    byRisk: count(donations.filter((d) => ACTIVE.includes(d.status)), (d) => d.risk?.level), byPriority: count(donations.filter((d) => ACTIVE.includes(d.status)), (d) => d.priority?.level),
    requestsByStatus: count(requests, (r) => r.status), perDay,
    totalKg: Math.round(donations.reduce((s, d) => s + d.quantityKg, 0)), completedKg: Math.round(donations.filter((d) => d.status === 'Completed').reduce((s, d) => s + d.quantityKg, 0)),
    expiredKg: Math.round(donations.filter((d) => d.status === 'Expired').reduce((s, d) => s + d.quantityKg, 0)),
    completionRate: closed.length ? Math.round((donations.filter((d) => d.status === 'Completed').length / closed.length) * 100) : null,
    note: 'Statistics describe only the records in this local database (demo/seed data is flagged isDemo). They are not real-world results.',
  });
});

exports.engineConfig = wrap(async (_req, res) => res.json(await getDefaultConfig()));
