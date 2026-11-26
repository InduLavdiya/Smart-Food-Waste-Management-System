const Donation = require('../models/Donation');
const PickupRequest = require('../models/PickupRequest');
const { notify } = require('./notify');
const { refreshDonation } = require('./priorityService');

const ACTIVE = ['Available', 'Requested', 'Accepted'];
const TERMINAL = ['Cancelled', 'Rejected', 'Expired', 'Completed'];

/** Derive donation status from its requests (single source of truth for the Available→…→Completed flow). */
async function recomputeStatus(donationId) {
  const d = await Donation.findById(donationId);
  if (!d || TERMINAL.includes(d.status)) return d;
  const reqs = await PickupRequest.find({ donation: donationId }).select('status').lean();
  const accepted = reqs.filter((r) => ['Accepted', 'Picked Up', 'Completed'].includes(r.status));
  const pending = reqs.filter((r) => r.status === 'Pending');
  let status;
  if (!accepted.length) status = pending.length ? 'Requested' : 'Available';
  else {
    const fully = d.remainingQuantityKg <= 0.0001;
    if (fully && accepted.every((r) => r.status === 'Completed')) status = 'Completed';
    else if (fully && accepted.every((r) => ['Picked Up', 'Completed'].includes(r.status))) status = 'Picked Up';
    else status = 'Accepted';
  }
  if (status !== d.status) await Donation.updateOne({ _id: d._id, status: { $nin: TERMINAL } }, { $set: { status } });
  return Donation.findById(donationId);
}

/** Move overdue, uncollected donations to Expired and close their open requests. Idempotent and safe to call often. */
async function expireOverdue() {
  const now = new Date();
  const overdue = await Donation.find({ status: { $in: ACTIVE }, pickupDeadline: { $lt: now } });
  let expired = 0;
  for (const d of overdue) {
    // Pending requests and accepted-but-never-picked-up requests lapse with the deadline.
    const open = await PickupRequest.find({ donation: d._id, status: { $in: ['Pending', 'Accepted'] } });
    let returnedKg = 0;
    for (const r of open) {
      const res = await PickupRequest.updateOne({ _id: r._id, status: r.status }, { $set: { status: 'Expired' }, $unset: { openKey: 1 } });
      if (res.modifiedCount) {
        if (r.status === 'Accepted') returnedKg += r.requestedQuantityKg;
        await notify(r.receiver, 'request_expired', 'Request expired', `The pickup deadline for "${d.foodName}" passed before collection.`, '/receiver/requests.html');
      }
    }
    const fulfilled = await PickupRequest.countDocuments({ donation: d._id, status: { $in: ['Picked Up', 'Completed'] } });
    if (!fulfilled) {
      const res = await Donation.updateOne({ _id: d._id, status: { $in: ACTIVE } },
        { $set: { status: 'Expired', statusReason: 'Pickup deadline passed without collection', unclaimedKg: d.quantityKg } });
      if (res.modifiedCount) { expired++; await notify(d.donor, 'donation_expired', 'Donation expired', `"${d.foodName}" was not collected before its deadline.`, `/donor/donation.html?id=${d._id}`); }
    } else {
      // Part of the quantity was collected; whatever was not collected can no longer be requested.
      await Donation.updateOne({ _id: d._id, status: { $in: ACTIVE } }, { $set: { unclaimedKg: d.remainingQuantityKg + returnedKg, remainingQuantityKg: 0 } });
      await recomputeStatus(d._id);
    }
    await refreshDonation(d._id).catch((e) => console.error('priority refresh failed', e.message));
  }
  return expired;
}

module.exports = { recomputeStatus, expireOverdue, ACTIVE, TERMINAL };
