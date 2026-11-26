const Donation = require('../models/Donation');
const PickupRequest = require('../models/PickupRequest');
const Org = require('../models/ReceiverOrganization');
const V = require('../utils/validate');
const { HttpError, wrap } = require('../utils/httpError');
const { notify } = require('../services/notify');
const { refreshDonation } = require('../services/priorityService');
const { recomputeStatus, expireOverdue, ACTIVE } = require('../services/lifecycle');
const { assessOrgForDonation } = require('../services/matching');
const { withLock } = require('../utils/mutex');

const POP = [{ path: 'donation', select: 'foodName category quantityKg remainingQuantityKg pickupDeadline status location storageCondition images priority risk' },
  { path: 'organization', select: 'orgName orgType capacityKg location' }, { path: 'receiver', select: 'name phone email' }, { path: 'donor', select: 'name phone businessName email' }];
const openKey = (don, rec) => `${don}:${rec}`;
const after = async (donationId) => { await recomputeStatus(donationId); await refreshDonation(donationId).catch((e) => console.error(e.message)); };

// Contact details are only shared once a request has been accepted.
function view(r, viewerRole) {
  const o = r.toObject();
  const shared = ['Accepted', 'Picked Up', 'Completed'].includes(o.status) || viewerRole === 'admin';
  if (!shared) {
    if (viewerRole === 'receiver' && o.donor) { delete o.donor.phone; delete o.donor.email; }
    if (viewerRole === 'donor' && o.receiver) { delete o.receiver.phone; delete o.receiver.email; }
  }
  return o;
}

exports.create = wrap(async (req, res) => {
  const b = req.body || {};
  const donationId = V.objectId(b.donationId, 'donationId');
  const qty = V.num(b.quantityKg, { min: 0.5, field: 'quantityKg', required: true });
  const org = await Org.findOne({ user: req.user._id });
  if (!org) throw new HttpError(404, 'Organization profile not found');
  if (org.verificationStatus !== 'verified') throw new HttpError(403, `Only verified receivers can request donations. Your status: ${org.verificationStatus}.`);
  await expireOverdue();
  const d = await Donation.findById(donationId);
  if (!d || !ACTIVE.includes(d.status)) throw new HttpError(409, 'This donation is no longer available');
  if (d.pickupDeadline <= new Date()) throw new HttpError(409, 'The pickup deadline for this donation has passed');
  if (d.remainingQuantityKg <= 0) throw new HttpError(409, 'The full quantity of this donation has already been allocated');
  const m = assessOrgForDonation(org, d);
  if (!m.ok) throw new HttpError(422, `Your organization is not suitable for this donation: ${m.reasons.join('; ')}`);
  if (qty > d.remainingQuantityKg + 1e-9) throw new HttpError(422, `Only ${d.remainingQuantityKg} kg remain available`, [{ field: 'quantityKg', message: `max ${d.remainingQuantityKg}` }]);
  if (qty > org.capacityKg) throw new HttpError(422, `Requested quantity exceeds your organization's capacity (${org.capacityKg} kg). Request a smaller quantity so the rest can go to others.`, [{ field: 'quantityKg', message: `max ${org.capacityKg}` }]);
  const pickup = V.date(b.proposedPickupTime, 'proposedPickupTime', false);
  if (pickup && (pickup > d.pickupDeadline || pickup < new Date(Date.now() - 60000))) throw new HttpError(422, 'Proposed pickup time must be between now and the donation deadline');
  let r;
  try {
    r = await PickupRequest.create({ donation: d._id, receiver: req.user._id, organization: org._id, donor: d.donor, requestedQuantityKg: qty,
      message: V.str(b.message, { max: 500, field: 'message' }), proposedPickupTime: pickup, openKey: openKey(d._id, req.user._id) });
  } catch (e) {
    if (e.code === 11000) throw new HttpError(409, 'You already have an open request for this donation');
    throw e;
  }
  await notify(d.donor, 'request_new', 'New pickup request', `${org.orgName} requested ${qty} kg of "${d.foodName}".`, `/donor/requests.html`);
  await after(d._id);
  res.status(201).json({ request: await PickupRequest.findById(r._id).populate(POP) });
});

exports.mine = wrap(async (req, res) => {
  await expireOverdue();
  const q = { receiver: req.user._id };
  if (req.query.status) q.status = { $in: String(req.query.status).split(',') };
  const list = await PickupRequest.find(q).sort({ createdAt: -1 }).limit(200).populate(POP);
  res.json({ requests: list.map((r) => view(r, 'receiver')) });
});

exports.incoming = wrap(async (req, res) => {
  await expireOverdue();
  const q = { donor: req.user._id };
  if (req.query.status) q.status = { $in: String(req.query.status).split(',') };
  const list = await PickupRequest.find(q).sort({ createdAt: -1 }).limit(200).populate(POP);
  res.json({ requests: list.map((r) => view(r, 'donor')) });
});

async function load(req, who) {
  const r = await PickupRequest.findById(V.objectId(req.params.id));
  if (!r) throw new HttpError(404, 'Request not found');
  if (who === 'donor' && String(r.donor) !== String(req.user._id)) throw new HttpError(403, 'This is not your donation');
  if (who === 'receiver' && String(r.receiver) !== String(req.user._id)) throw new HttpError(403, 'This is not your request');
  return r;
}
const populated = async (id, role) => view(await PickupRequest.findById(id).populate(POP), role);

/**
 * Accept - three layers protect against over-allocating a donation when several accepts race:
 *  1. ONE atomic conditional update reserves the quantity (only succeeds if remaining >= requested and the
 *     donation is still open). On MongoDB, a single-document findOneAndUpdate is atomic.
 *  2. The request flips Pending->Accepted with a conditional update; if it loses that race the reservation is released.
 *  3. A per-donation in-process lock serializes accepts inside one Node process, and an invariant check
 *     (sum of accepted quantities <= donation quantity) rolls back any accept that would break it. This keeps the
 *     rule true even on MongoDB-compatible servers whose update is not strictly atomic (we hit exactly that with FerretDB in testing).
 * For a multi-instance deployment, layers 1+2 on real MongoDB (or a transaction on a replica set) are the guarantee.
 */
exports.accept = wrap(async (req, res) => {
  const r0 = await load(req, 'donor');
  const note = V.str(req.body?.note, { max: 500, field: 'note' });
  await withLock(String(r0.donation), async () => {
    const r = await PickupRequest.findById(r0._id);
    if (r.status !== 'Pending') throw new HttpError(409, `Request is already ${r.status}`);
    const reserved = await Donation.findOneAndUpdate(
      { _id: r.donation, status: { $in: ACTIVE }, pickupDeadline: { $gt: new Date() }, remainingQuantityKg: { $gte: r.requestedQuantityKg } },
      { $inc: { remainingQuantityKg: -r.requestedQuantityKg } }, { returnDocument: 'after' });
    if (!reserved) throw new HttpError(409, 'Cannot accept: not enough unallocated quantity remains, or the donation is closed/expired');
    const rollback = () => Donation.updateOne({ _id: r.donation }, { $inc: { remainingQuantityKg: r.requestedQuantityKg } });
    const upd = await PickupRequest.findOneAndUpdate({ _id: r._id, status: 'Pending' },
      { $set: { status: 'Accepted', acceptedAt: new Date(), responseNote: note } }, { returnDocument: 'after' });
    if (!upd) { await rollback(); throw new HttpError(409, 'Request was already processed'); }
    // invariant check
    const accepted = await PickupRequest.find({ donation: r.donation, status: { $in: ['Accepted', 'Picked Up', 'Completed'] } }).select('requestedQuantityKg').lean();
    const total = accepted.reduce((sum, x) => sum + x.requestedQuantityKg, 0);
    if (total > reserved.quantityKg + 1e-6 || reserved.remainingQuantityKg < -1e-6) {
      await PickupRequest.updateOne({ _id: r._id }, { $set: { status: 'Pending' }, $unset: { acceptedAt: 1 } });
      await rollback();
      throw new HttpError(409, 'Cannot accept: the donation quantity was allocated by a concurrent request');
    }
    await notify(r.receiver, 'request_accepted', 'Request accepted', `Your request for "${reserved.foodName}" was accepted. Contact details are now visible.`, '/receiver/requests.html');
  });
  await after(r0.donation);
  res.json({ request: await populated(r0._id, 'donor') });
});

exports.reject = wrap(async (req, res) => {
  const r = await load(req, 'donor');
  const upd = await PickupRequest.findOneAndUpdate({ _id: r._id, status: 'Pending' },
    { $set: { status: 'Rejected', rejectedAt: new Date(), responseNote: V.str(req.body?.note, { max: 500, field: 'note' }) }, $unset: { openKey: 1 } }, { returnDocument: 'after' });
  if (!upd) throw new HttpError(409, `Request is already ${r.status}`);
  const d = await Donation.findById(r.donation).select('foodName');
  await notify(r.receiver, 'request_rejected', 'Request declined', `Your request for "${d?.foodName}" was declined.${upd.responseNote ? ' Note: ' + upd.responseNote : ''}`, '/receiver/requests.html');
  await after(r.donation);
  res.json({ request: await populated(r._id, 'donor') });
});

exports.cancel = wrap(async (req, res) => {
  const r = await load(req, 'receiver');
  if (!['Pending', 'Accepted'].includes(r.status)) throw new HttpError(409, `A ${r.status} request cannot be cancelled`);
  const prev = r.status;
  const upd = await PickupRequest.findOneAndUpdate({ _id: r._id, status: prev }, { $set: { status: 'Cancelled', cancelledAt: new Date() }, $unset: { openKey: 1 } }, { returnDocument: 'after' });
  if (!upd) throw new HttpError(409, 'Request changed; please refresh');
  if (prev === 'Accepted') await Donation.updateOne({ _id: r.donation, status: { $in: ACTIVE } }, { $inc: { remainingQuantityKg: r.requestedQuantityKg } });
  const d = await Donation.findById(r.donation).select('foodName');
  await notify(r.donor, 'request_cancelled', 'Request cancelled', `A receiver cancelled their request for "${d?.foodName}".`, '/donor/requests.html');
  await after(r.donation);
  res.json({ request: await populated(r._id, 'receiver') });
});

exports.markPickedUp = wrap(async (req, res) => {
  const r = await load(req, 'receiver');
  const d = await Donation.findById(r.donation);
  if (d && d.pickupDeadline < new Date()) throw new HttpError(409, 'The pickup deadline has passed');
  const upd = await PickupRequest.findOneAndUpdate({ _id: r._id, status: 'Accepted' }, { $set: { status: 'Picked Up', pickedUpAt: new Date() } }, { returnDocument: 'after' });
  if (!upd) throw new HttpError(409, `Only accepted requests can be marked as picked up (currently ${r.status})`);
  await notify(r.donor, 'picked_up', 'Food picked up', `"${d?.foodName}" was marked as picked up.`, '/donor/requests.html');
  await after(r.donation);
  res.json({ request: await populated(r._id, 'receiver') });
});

exports.markCompleted = wrap(async (req, res) => {
  const r = await PickupRequest.findById(V.objectId(req.params.id));
  if (!r) throw new HttpError(404, 'Request not found');
  const uid = String(req.user._id);
  if (uid !== String(r.receiver) && uid !== String(r.donor)) throw new HttpError(403, 'Not allowed');
  const upd = await PickupRequest.findOneAndUpdate({ _id: r._id, status: 'Picked Up' }, { $set: { status: 'Completed', completedAt: new Date() }, $unset: { openKey: 1 } }, { returnDocument: 'after' });
  if (!upd) throw new HttpError(409, `Only picked-up requests can be completed (currently ${r.status})`);
  const other = uid === String(r.receiver) ? r.donor : r.receiver;
  await notify(other, 'completed', 'Collection completed', 'A collection was marked as completed.', uid === String(r.receiver) ? '/donor/requests.html' : '/receiver/history.html');
  await after(r.donation);
  res.json({ request: await populated(r._id, req.user.role) });
});
