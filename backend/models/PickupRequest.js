const mongoose = require('mongoose');
const C = require('../utils/constants');

const requestSchema = new mongoose.Schema({
  donation: { type: mongoose.Schema.Types.ObjectId, ref: 'Donation', required: true, index: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'ReceiverOrganization', required: true },
  donor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  requestedQuantityKg: { type: Number, required: true, min: 0.5 },
  message: { type: String, trim: true, maxlength: 500 },
  proposedPickupTime: Date,
  status: { type: String, enum: C.REQUEST_STATUS, default: 'Pending', index: true },
  responseNote: { type: String, maxlength: 500 },
  // set only while the request is open so a receiver cannot hold two open requests for one donation
  openKey: { type: String, unique: true, sparse: true },
  acceptedAt: Date, rejectedAt: Date, pickedUpAt: Date, completedAt: Date, cancelledAt: Date,
  isDemo: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('PickupRequest', requestSchema);
