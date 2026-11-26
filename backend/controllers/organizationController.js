const Org = require('../models/ReceiverOrganization');
const User = require('../models/User');
const V = require('../utils/validate');
const { HttpError, wrap } = require('../utils/httpError');
const { readOrg, readLocation } = require('./authController');
const { refreshActive } = require('../services/priorityService');
const { notifyMany } = require('../services/notify');

exports.getMine = wrap(async (req, res) => {
  const org = await Org.findOne({ user: req.user._id });
  if (!org) throw new HttpError(404, 'Organization not found');
  res.json({ organization: org });
});

exports.updateMine = wrap(async (req, res) => {
  const org = await Org.findOne({ user: req.user._id });
  if (!org) throw new HttpError(404, 'Organization not found');
  const b = req.body || {};
  const changes = readOrg(b, true);
  if (b.isAvailable !== undefined) changes.isAvailable = !!b.isAvailable;
  if (b.address !== undefined || b.city !== undefined || b.lat !== undefined || b.lng !== undefined) {
    const loc = readLocation({ ...org.location.toObject(), ...b });
    changes.location = Object.fromEntries(Object.entries(loc).filter(([, v]) => v !== undefined));
  }
  // Changing identity details of a rejected org re-opens it for review.
  const resubmit = org.verificationStatus === 'rejected' && (changes.orgName || changes.registrationNumber || changes.description);
  Object.assign(org, changes);
  if (resubmit) { org.verificationStatus = 'pending'; org.verificationNote = undefined; }
  await org.save();
  if (resubmit) {
    const admins = await User.find({ role: 'admin', status: 'active' }).select('_id');
    await notifyMany(admins.map((a) => a._id), 'org_pending', 'NGO resubmitted for verification', `${org.orgName} updated its details.`, '/admin/verification.html');
  }
  // capacity / categories / availability change which donations are "suitable" -> recalculate priorities
  refreshActive().catch((e) => console.error(e.message));
  res.json({ organization: org });
});
