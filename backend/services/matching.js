const ReceiverOrganization = require('../models/ReceiverOrganization');
const User = require('../models/User');
const config = require('../config');
const { distanceKm } = require('../utils/geo');

function storageOk(org, storage) {
  const caps = org.storageCapabilities || [];
  if (storage === 'Frozen') return caps.includes('Frozen');
  if (storage === 'Refrigerated') return caps.includes('Refrigerated') || caps.includes('Frozen');
  return true;
}

/** Verified, active, available receivers that can take this category/storage within the match radius. */
async function findSuitableReceivers(donation) {
  const orgs = await ReceiverOrganization.find({
    verificationStatus: 'verified', isAvailable: true, acceptedCategories: donation.category,
  }).lean();
  if (!orgs.length) return [];
  const active = new Set((await User.find({ _id: { $in: orgs.map((o) => o.user) }, status: 'active' }).select('_id').lean()).map((u) => String(u._id)));
  const out = [];
  for (const o of orgs) {
    if (!active.has(String(o.user)) || !storageOk(o, donation.storageCondition)) continue;
    const d = distanceKm(donation.location, o.location);
    if (d.km == null || d.km > config.matchRadiusKm) continue;
    out.push({ org: o, distanceKm: d.km, approx: d.approx });
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}

function summarize(suitable) {
  return {
    suitableReceiverCount: suitable.length,
    maxReceiverCapacityKg: suitable.reduce((m, s) => Math.max(m, s.org.capacityKg), 0),
    totalReceiverCapacityKg: suitable.reduce((m, s) => m + s.org.capacityKg, 0),
    nearestReceiverKm: suitable.length ? suitable[0].distanceKm : null,
    distanceEstimated: suitable.length ? suitable[0].approx : true,
  };
}

/** Is this one receiver organization suitable for this donation (used for request validation + "nearby" lists)? */
function assessOrgForDonation(org, donation) {
  const reasons = [];
  if (org.verificationStatus !== 'verified') reasons.push('Organization is not verified');
  if (!org.isAvailable) reasons.push('Organization has paused intake');
  if (!(org.acceptedCategories || []).includes(donation.category)) reasons.push(`Does not accept ${donation.category}`);
  if (!storageOk(org, donation.storageCondition)) reasons.push(`No ${donation.storageCondition} storage capability`);
  const d = distanceKm(donation.location, org.location);
  return { ok: reasons.length === 0, reasons, distanceKm: d.km, distanceApprox: d.approx };
}

module.exports = { findSuitableReceivers, summarize, assessOrgForDonation, storageOk };
