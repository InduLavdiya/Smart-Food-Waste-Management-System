const Donation = require('../models/Donation');
const config = require('../config');
const ml = require('./mlClient');
const fallback = require('./priorityFallback');
const { findSuitableReceivers, summarize } = require('./matching');

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const CLOSED = ['Cancelled', 'Rejected', 'Completed', 'Expired'];

/** Build ML + engine inputs from the donation and the CURRENT receiver landscape. */
async function buildInputs(donation, donorUser) {
  const suitable = await findSuitableReceivers(donation);
  const ctx = summarize(suitable);
  const now = Date.now();
  const hours = (new Date(donation.pickupDeadline).getTime() - now) / 3.6e6;
  const qty = donation.remainingQuantityKg > 0 ? donation.remainingQuantityKg : donation.quantityKg;
  const sincePrep = donation.preparedAt ? (now - new Date(donation.preparedAt).getTime()) / 3.6e6 : null;

  // Values passed to the ML model are clamped to the training range so the model is never asked to extrapolate;
  // the priority engine receives the REAL (unclamped) numbers.
  const prediction_input = {
    donor_type: donorUser?.donorType || 'Household',
    city: donation.location.city,
    food_category: donation.category,
    quantity_kg: clamp(qty, 2.1, 199.9),
    time_remaining_hours: clamp(hours, 0.25, 11.97),
    perishable: donation.perishable ? 'Yes' : 'No',
    storage_condition: donation.storageCondition,
    distance_km: clamp(ctx.nearestReceiverKm ?? 20, 0.53, 20),
    receiver_capacity_kg: clamp(ctx.maxReceiverCapacityKg || 10.4, 10.4, 249.9),
    suitable_receiver_count: clamp(ctx.suitableReceiverCount, 0, 5),
    allergen_info: donation.allergenInfo || 'None specified',
  };
  const engine_input = {
    time_remaining_hours: hours, quantity_kg: qty,
    perishable: donation.perishable ? 'Yes' : 'No', storage_condition: donation.storageCondition,
    food_category: donation.category,
    suitable_receiver_count: ctx.suitableReceiverCount,
    max_receiver_capacity_kg: ctx.maxReceiverCapacityKg,
    total_receiver_capacity_kg: ctx.totalReceiverCapacityKg,
    nearest_receiver_km: ctx.nearestReceiverKm,
    is_expired: hours <= 0, hours_since_prepared: sincePrep, status: donation.status,
  };
  return { prediction_input, engine_input, ctx, hours };
}

/** Recompute risk + priority + recommendation and persist the snapshot. */
async function refreshDonation(donationOrId) {
  const donation = typeof donationOrId.populate === 'function' ? donationOrId : await Donation.findById(donationOrId);
  if (!donation) return null;
  await donation.populate('donor', 'donorType');
  const { prediction_input, engine_input, ctx, hours } = await buildInputs(donation, donation.donor);

  let risk, pr, source = 'ml-service';
  const closed = CLOSED.includes(donation.status) || hours <= 0;
  try {
    if (closed) {
      // No ML call needed for closed/expired donations; engine safety gates decide.
      const r = await ml.priority({ engine_input: { ...engine_input, risk_level: donation.risk?.level || 'Medium' } });
      risk = donation.risk?.level ? { ...donation.risk.toObject?.() } : { level: 'Unknown', source };
      pr = r.priority;
    } else {
      const r = await ml.priority({ prediction_input, engine_input });
      risk = { probability: r.prediction.risk_probability, level: r.prediction.risk_level, prediction: r.prediction.prediction,
        source, warnings: r.prediction.warnings || [], computedAt: new Date() };
      pr = r.priority;
    }
  } catch (err) {
    source = 'fallback-heuristic';
    const h = fallback.heuristicRisk({ ...prediction_input, ...engine_input, nearest_receiver_km: ctx.nearestReceiverKm ?? 99,
      max_receiver_capacity_kg: ctx.maxReceiverCapacityKg });
    risk = closed && donation.risk?.level ? donation.risk.toObject() : { probability: h.probability, level: h.level,
      prediction: h.probability >= 0.5 ? 'Uncollected' : 'Collected', source,
      warnings: [`ML service unavailable (${err.message}); using heuristic fallback`], computedAt: new Date() };
    pr = fallback.evaluate({ ...engine_input, risk_level: risk.level });
  }

  const priority = {
    level: pr.priority, urgent: !!pr.urgent, score: pr.score, recommendedAction: pr.recommended_action,
    actions: pr.actions, reasons: pr.reasons, computedAt: new Date(),
    context: { suitableReceiverCount: ctx.suitableReceiverCount, maxReceiverCapacityKg: ctx.maxReceiverCapacityKg,
      nearestReceiverKm: ctx.nearestReceiverKm, distanceEstimated: ctx.distanceEstimated, hoursRemaining: Math.round(hours * 100) / 100 },
  };
  await Donation.updateOne({ _id: donation._id }, { $set: { risk, priority } });
  return { risk, priority };
}

/** Recompute all active donations (used when receiver availability changes, and by the periodic job). */
async function refreshActive({ olderThanMinutes = 0 } = {}) {
  const q = { status: { $in: ['Available', 'Requested', 'Accepted'] } };
  if (olderThanMinutes) q.$or = [{ 'priority.computedAt': { $lt: new Date(Date.now() - olderThanMinutes * 60000) } }, { 'priority.computedAt': null }];
  const list = await Donation.find(q).select('_id');
  let n = 0;
  for (const d of list) { try { await refreshDonation(d._id); n++; } catch (e) { console.error('refresh failed', d._id, e.message); } }
  return n;
}

module.exports = { refreshDonation, refreshActive, buildInputs };
