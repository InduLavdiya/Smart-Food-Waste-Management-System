const mongoose = require('mongoose');
const C = require('../utils/constants');

const orgSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  orgName: { type: String, required: true, trim: true, minlength: 2, maxlength: 150 },
  orgType: { type: String, enum: C.ORG_TYPES, required: true },
  registrationNumber: { type: String, trim: true, maxlength: 60 },
  contactPerson: { type: String, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 600 },
  location: {
    address: { type: String, trim: true, maxlength: 300 },
    city: { type: String, trim: true, maxlength: 80 },
    lat: { type: Number, min: -90, max: 90 },
    lng: { type: Number, min: -180, max: 180 },
  },
  capacityKg: { type: Number, required: true, min: 1, max: 100000 },   // max quantity it can accept per pickup
  acceptedCategories: [{ type: String, enum: C.FOOD_CATEGORIES }],
  storageCapabilities: [{ type: String, enum: C.STORAGE }],           // what it can store (cold chain etc.)
  isAvailable: { type: Boolean, default: true },                       // receiver can pause intake
  verificationStatus: { type: String, enum: C.VERIFICATION, default: 'pending' },
  verificationNote: { type: String, maxlength: 500 },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: Date,
  isDemo: { type: Boolean, default: false },
}, { timestamps: true });

orgSchema.index({ verificationStatus: 1, isAvailable: 1 });
module.exports = mongoose.model('ReceiverOrganization', orgSchema);
