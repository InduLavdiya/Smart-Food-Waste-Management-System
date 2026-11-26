const Donation = require('../models/Donation');
const PickupRequest = require('../models/PickupRequest');
const Org = require('../models/ReceiverOrganization');
const C = require('../utils/constants');
const V = require('../utils/validate');
const { HttpError, wrap } = require('../utils/httpError');
const { donationDTO } = require('./dto');
const { removeFiles } = require('../middleware/upload');
const { refreshDonation } = require('../services/priorityService');
const { expireOverdue, recomputeStatus } = require('../services/lifecycle');
const { assessOrgForDonation } = require('../services/matching');
const { notify } = require('../services/notify');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DONOR_FIELDS = 'name businessName donorType';

function readDonationBody(b, existing) {
  const now = new Date();
  const out = {
    foodName: V.str(b.foodName, { min: 2, max: 120, field: 'foodName', required: !existing }),
    category: V.oneOf(b.category, C.FOOD_CATEGORIES, 'category', !existing),
    quantityKg: V.num(b.quantityKg, { min: 0.5, max: 5000, field: 'quantityKg', required: !existing }),
    availableFrom: V.date(b.availableFrom, 'availableFrom', false),
    pickupDeadline: V.date(b.pickupDeadline, 'pickupDeadline', !existing),
    preparedAt: V.date(b.preparedAt, 'preparedAt', false),
    storageCondition: V.oneOf(b.storageCondition, C.STORAGE, 'storageCondition', !existing),
    ingredients: V.str(b.ingredients, { max: 600, field: 'ingredients' }),
    allergenInfo: V.oneOf(b.allergenInfo, C.ALLERGENS, 'allergenInfo', false),
    allergenNotes: V.str(b.allergenNotes, { max: 300, field: 'allergenNotes' }),
  };
  if (b.perishable !== undefined) out.perishable = ['true', true, 'Yes', 'yes', '1', 1].includes(b.perishable);
  else if (!existing) throw new HttpError(422, 'perishable is required', [{ field: 'perishable', message: 'required' }]);
  if (b.address !== undefined || b.city !== undefined || b.lat !== undefined || b.lng !== undefined || !existing) {
    const base = existing?.location?.toObject?.() || {};
    const loc = { address: V.str(b.address ?? base.address, { max: 300, field: 'address', required: true }),
      city: V.str(b.city ?? base.city, { max: 80, field: 'city', required: true }),
      lat: V.num(b.lat ?? base.lat, { min: -90, max: 90, field: 'lat' }), lng: V.num(b.lng ?? base.lng, { min: -180, max: 180, field: 'lng' }) };
    out.location = Object.fromEntries(Object.entries(loc).filter(([, v]) => v !== undefined));
  }
  const from = out.availableFrom || existing?.availableFrom || now;
  const deadline = out.pickupDeadline || existing?.pickupDeadline;
  if (deadline && deadline <= now) throw new HttpError(422, 'Pickup deadline must be in the future', [{ field: 'pickupDeadline', message: 'must be in the future' }]);
  if (deadline && deadline <= from) throw new HttpError(422, 'Pickup deadline must be after the available-from time', [{ field: 'pickupDeadline', message: 'must be after availableFrom' }]);
  if (deadline && deadline - now > 72 * 3.6e6) throw new HttpError(422, 'Pickup deadline can be at most 72 hours from now', [{ field: 'pickupDeadline', message: 'max 72 hours ahead' }]);
  if (out.preparedAt && out.preparedAt > now) throw new HttpError(422, 'preparedAt cannot be in the future', [{ field: 'preparedAt', message: 'cannot be in the future' }]);
  if (!existing) out.availableFrom = from;
  Object.keys(out).forEach((k) => out[k] === undefined && delete out[k]);
  return out;
}

exports.create = wrap(async (req, res) => {
  try {
    const data = readDonationBody(req.body || {});
    const d = await Donation.create({ ...data, donor: req.user._id, remainingQuantityKg: data.quantityKg,
      images: (req.files || []).map((f) => f.filename), status: 'Available' });
    await refreshDonation(d);
    res.status(201).json({ donation: donationDTO(await Donation.findById(d._id).populate('donor', DONOR_FIELDS)) });
  } catch (e) { removeFiles(req.files); throw e; }
});

exports.mine = wrap(async (req, res) => {
  await expireOverdue();
  const q = { donor: req.user._id };
  if (req.query.status) q.status = V.oneOf(req.query.status, C.DONATION_STATUS, 'status');
  const list = await Donation.find(q).sort({ createdAt: -1 }).limit(200).populate('donor', DONOR_FIELDS);
  const pend = await PickupRequest.find({ donor: req.user._id, status: 'Pending' }).select('donation').lean();
  const map = {}; pend.forEach((p) => { map[String(p.donation)] = (map[String(p.donation)] || 0) + 1; });
  res.json({ donations: list.map((d) => donationDTO(d, { pendingRequests: map[String(d._id)] || 0 })) });
});

/** Browse: receivers/admin. Active, still-requestable donations only (unless admin asks otherwise). */
async function browse(req, res, { nearbyOnly = false } = {}) {
  await expireOverdue();
  const { q, category, city, storage, risk, priority, urgent, sort = 'priority' } = req.query;
  const page = Math.max(1, parseInt(req.query.page || '1', 10)); const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const filter = { status: { $in: ['Available', 'Requested', 'Accepted'] }, pickupDeadline: { $gt: new Date() }, remainingQuantityKg: { $gt: 0 } };
  if (q) filter.foodName = { $regex: esc(String(q).slice(0, 60)), $options: 'i' };
  if (category) filter.category = V.oneOf(category, C.FOOD_CATEGORIES, 'category');
  if (city) filter['location.city'] = { $regex: `^${esc(String(city).slice(0, 80))}$`, $options: 'i' };
  if (storage) filter.storageCondition = V.oneOf(storage, C.STORAGE, 'storage');
  if (risk) filter['risk.level'] = V.oneOf(risk, ['Low', 'Medium', 'High'], 'risk');
  if (priority) filter['priority.level'] = V.oneOf(priority, ['Low', 'Medium', 'High'], 'priority');
  if (urgent === 'true') filter['priority.urgent'] = true;
  const sortMap = { priority: { 'priority.urgent': -1, 'priority.score': -1, pickupDeadline: 1 }, deadline: { pickupDeadline: 1 }, newest: { createdAt: -1 }, quantity: { remainingQuantityKg: -1 } };
  const org = req.user.role === 'receiver' ? await Org.findOne({ user: req.user._id }).lean() : null;

  let items;
  let total;
  if (nearbyOnly || sort === 'distance') {
    // distance is computed per receiver, so filter/sort in memory (prototype scale)
    const all = await Donation.find(filter).populate('donor', DONOR_FIELDS).limit(500);
    items = all.map((d) => ({ d, m: org ? assessOrgForDonation(org, d) : { ok: true, reasons: [], distanceKm: null } }));
    if (nearbyOnly) items = items.filter((x) => x.m.ok);
    items.sort((a, b) => (a.m.distanceKm ?? 1e9) - (b.m.distanceKm ?? 1e9));
    total = items.length; items = items.slice((page - 1) * limit, page * limit);
  } else {
    total = await Donation.countDocuments(filter);
    const list = await Donation.find(filter).sort(sortMap[sort] || sortMap.priority).skip((page - 1) * limit).limit(limit).populate('donor', DONOR_FIELDS);
    items = list.map((d) => ({ d, m: org ? assessOrgForDonation(org, d) : null }));
  }
  res.json({ total, page, limit, donations: items.map(({ d, m }) => donationDTO(d, { match: m })) });
}
exports.browse = wrap((req, res) => browse(req, res));
exports.nearby = wrap((req, res) => browse(req, res, { nearbyOnly: true }));

exports.getOne = wrap(async (req, res) => {
  await expireOverdue();
  const d = await Donation.findById(V.objectId(req.params.id)).populate('donor', DONOR_FIELDS);
  if (!d) throw new HttpError(404, 'Donation not found');
  const isOwner = String(d.donor._id) === String(req.user._id);
  if (req.user.role === 'donor' && !isOwner) throw new HttpError(403, 'You can only view your own donations');
  const extra = {};
  if (req.user.role === 'receiver') {
    const org = await Org.findOne({ user: req.user._id }).lean();
    extra.match = org ? assessOrgForDonation(org, d) : null;
    const mine = await PickupRequest.findOne({ donation: d._id, receiver: req.user._id }).sort({ createdAt: -1 });
    extra.myRequest = mine;
    if (d.status === 'Cancelled' || d.status === 'Rejected') { if (!mine) throw new HttpError(404, 'Donation not found'); }
  }
  res.json({ donation: donationDTO(d, extra) });
});

exports.update = wrap(async (req, res) => {
  try {
    const d = await Donation.findOne({ _id: V.objectId(req.params.id), donor: req.user._id });
    if (!d) throw new HttpError(404, 'Donation not found');
    if (!['Available', 'Requested'].includes(d.status)) throw new HttpError(409, `A donation that is ${d.status} can no longer be edited`);
    if (await PickupRequest.exists({ donation: d._id, status: { $in: ['Accepted', 'Picked Up', 'Completed'] } })) throw new HttpError(409, 'Donation already has accepted requests');
    const data = readDonationBody(req.body || {}, d);
    Object.assign(d, data);
    if (data.quantityKg !== undefined) d.remainingQuantityKg = data.quantityKg;
    if (req.files?.length) d.images = [...d.images, ...req.files.map((f) => f.filename)].slice(-3);
    await d.save();
    await refreshDonation(d);
    res.json({ donation: donationDTO(await Donation.findById(d._id).populate('donor', DONOR_FIELDS)) });
  } catch (e) { removeFiles(req.files); throw e; }
});

exports.cancel = wrap(async (req, res) => {
  const reason = V.str(req.body?.reason, { max: 300, field: 'reason' });
  const d = await Donation.findOne({ _id: V.objectId(req.params.id), donor: req.user._id });
  if (!d) throw new HttpError(404, 'Donation not found');
  if (await PickupRequest.exists({ donation: d._id, status: { $in: ['Picked Up', 'Completed'] } })) throw new HttpError(409, 'Food has already been collected; it cannot be cancelled');
  const res1 = await Donation.updateOne({ _id: d._id, status: { $in: ['Available', 'Requested', 'Accepted'] } }, { $set: { status: 'Cancelled', statusReason: reason || 'Cancelled by donor' } });
  if (!res1.modifiedCount) throw new HttpError(409, `Donation is already ${d.status}`);
  const open = await PickupRequest.find({ donation: d._id, status: { $in: ['Pending', 'Accepted'] } });
  for (const r of open) {
    await PickupRequest.updateOne({ _id: r._id }, { $set: { status: 'Cancelled', cancelledAt: new Date(), responseNote: 'Donation cancelled by donor' }, $unset: { openKey: 1 } });
    await notify(r.receiver, 'donation_cancelled', 'Donation cancelled', `The donor cancelled "${d.foodName}".`, '/receiver/requests.html');
  }
  await refreshDonation(d._id);
  res.json({ donation: donationDTO(await Donation.findById(d._id).populate('donor', DONOR_FIELDS)) });
});

exports.recalculate = wrap(async (req, res) => {
  const filter = { _id: V.objectId(req.params.id) };
  if (req.user.role === 'donor') filter.donor = req.user._id;
  const d = await Donation.findOne(filter);
  if (!d) throw new HttpError(404, 'Donation not found');
  await expireOverdue(); await recomputeStatus(d._id); await refreshDonation(d._id);
  res.json({ donation: donationDTO(await Donation.findById(d._id).populate('donor', DONOR_FIELDS)) });
});

exports.requestsFor = wrap(async (req, res) => {
  const filter = { _id: V.objectId(req.params.id) };
  if (req.user.role === 'donor') filter.donor = req.user._id;
  if (!(await Donation.exists(filter))) throw new HttpError(404, 'Donation not found');
  const reqs = await PickupRequest.find({ donation: req.params.id }).sort({ createdAt: -1 }).populate('organization', 'orgName orgType capacityKg').populate('receiver', 'name phone email');
  res.json({ requests: reqs });
});
