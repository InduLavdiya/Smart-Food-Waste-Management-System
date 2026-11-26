const mongoose = require('mongoose');
const C = require('../utils/constants');

const locationSchema = new mongoose.Schema({
  address: { type: String, trim: true, maxlength: 300 },
  city: { type: String, trim: true, maxlength: 80 },
  lat: { type: Number, min: -90, max: 90 },
  lng: { type: Number, min: -180, max: 180 },
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: C.ROLES, required: true },
  phone: { type: String, trim: true, maxlength: 20 },
  donorType: { type: String, enum: C.DONOR_TYPES },        // donors only
  businessName: { type: String, trim: true, maxlength: 120 }, // donors only (optional)
  location: { type: locationSchema, default: () => ({}) },
  status: { type: String, enum: ['active', 'suspended'], default: 'active' },
  isDemo: { type: Boolean, default: false },                 // true for seed-script demo accounts
  lastLoginAt: Date,
  passwordChangedAt: Date,                                   // set by the OTP reset; older login tokens are rejected
}, { timestamps: true });

userSchema.index({ role: 1, status: 1 });
userSchema.methods.toSafeJSON = function () {
  const o = this.toObject();
  delete o.passwordHash; delete o.__v;
  return o;
};
module.exports = mongoose.model('User', userSchema);
