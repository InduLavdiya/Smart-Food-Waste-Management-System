const mongoose = require('mongoose');

/** One active password-reset OTP per user (a new request replaces it; expiry is enforced in the controller). Only a keyed hash of the OTP is stored. */
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  otpHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  sentAt: { type: Date, default: Date.now },
}, { timestamps: true });
module.exports = mongoose.model('PasswordReset', schema);
