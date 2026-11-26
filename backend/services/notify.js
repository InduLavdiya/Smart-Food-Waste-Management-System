const Notification = require('../models/Notification');
async function notify(userId, type, title, message, link) {
  try { await Notification.create({ user: userId, type, title, message, link }); } catch (e) { console.error('notify failed:', e.message); }
}
async function notifyMany(userIds, type, title, message, link) {
  await Promise.all([...new Set(userIds.map(String))].map((u) => notify(u, type, title, message, link)));
}
module.exports = { notify, notifyMany };
