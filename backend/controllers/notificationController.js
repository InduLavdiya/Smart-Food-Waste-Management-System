const Notification = require('../models/Notification');
const V = require('../utils/validate');
const { wrap, HttpError } = require('../utils/httpError');
exports.list = wrap(async (req, res) => {
  const items = await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(50);
  res.json({ notifications: items, unread: await Notification.countDocuments({ user: req.user._id, read: false }) });
});
exports.read = wrap(async (req, res) => {
  const r = await Notification.updateOne({ _id: V.objectId(req.params.id), user: req.user._id }, { $set: { read: true } });
  if (!r.matchedCount) throw new HttpError(404, 'Notification not found');
  res.json({ ok: true });
});
exports.readAll = wrap(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { $set: { read: true } });
  res.json({ ok: true });
});
