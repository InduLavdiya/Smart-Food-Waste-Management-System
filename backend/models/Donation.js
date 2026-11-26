const mongoose = require('mongoose');
const C = require('../utils/constants');

const donationSchema = new mongoose.Schema({
  donor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  foodName: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  category: { type: String, enum: C.FOOD_CATEGORIES, required: true },
  quantityKg: { type: Number, required: true, min: 0.5, max: 5000 },
  remainingQuantityKg: { type: Number, required: true, min: 0 },   // not yet allocated to an accepted request
  availableFrom: { type: Date, required: true },
  pickupDeadline: { type: Date, required: true, index: true },
  preparedAt: Date,                                                 // optional: used by food-safety holding rules
  location: {
    address: { type: String, required: true, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    lat: { type: Number, min: -90, max: 90 },
    lng: { type: Number, min: -180, max: 180 },
  },
  storageCondition: { type: String, enum: C.STORAGE, required: true },
  perishable: { type: Boolean, required: true },
  ingredients: { type: String, trim: true, maxlength: 600 },
  allergenInfo: { type: String, enum: C.ALLERGENS, default: 'None specified' },
  allergenNotes: { type: String, trim: true, maxlength: 300 },
  images: [{ type: String, maxlength: 200 }],
  status: { type: String, enum: C.DONATION_STATUS, default: 'Available', index: true },
  statusReason: { type: String, maxlength: 500 },                  // e.g. admin removal reason / cancel reason
  unclaimedKg: { type: Number, default: 0 },                       // quantity left over when deadline passed

  // ----- ML risk prediction snapshot -----
  risk: {
    probability: Number,
    level: { type: String, enum: ['Low', 'Medium', 'High', 'Unknown'] },
    prediction: String,
    source: { type: String, enum: ['ml-service', 'fallback-heuristic'] },
    warnings: [String],
    computedAt: Date,
  },
  // ----- dynamic priority + recommendation snapshot -----
  priority: {
    level: String,                // Low | Medium | High | Expired | Safety Hold | Closed
    urgent: { type: Boolean, default: false },
    score: Number,
    recommendedAction: String,
    actions: [String],
    reasons: [String],
    context: {                    // receiver-side numbers the engine used
      suitableReceiverCount: Number, maxReceiverCapacityKg: Number, nearestReceiverKm: Number,
      distanceEstimated: Boolean, hoursRemaining: Number,
    },
    computedAt: Date,
  },
  isDemo: { type: Boolean, default: false },
}, { timestamps: true });

donationSchema.index({ status: 1, pickupDeadline: 1 });
donationSchema.index({ 'priority.urgent': 1, 'priority.level': 1 });
module.exports = mongoose.model('Donation', donationSchema);
