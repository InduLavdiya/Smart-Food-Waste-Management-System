const mongoose = require('mongoose');
const notificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, required: true, maxlength: 40 },
  title: { type: String, required: true, maxlength: 150 },
  message: { type: String, required: true, maxlength: 500 },
  link: { type: String, maxlength: 200 },
  read: { type: Boolean, default: false },
}, { timestamps: true });
notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
module.exports = mongoose.model('Notification', notificationSchema);
