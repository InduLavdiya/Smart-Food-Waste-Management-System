const toObj = (d) => (d && typeof d.toObject === 'function' ? d.toObject() : d);

function donationDTO(d, extra = {}) {
  const o = toObj(d);
  const donor = o.donor && o.donor._id ? { _id: o.donor._id, name: o.donor.name, businessName: o.donor.businessName, donorType: o.donor.donorType } : o.donor;
  return { ...o, __v: undefined, donor, images: (o.images || []).map((f) => `/uploads/${f}`),
    hoursRemaining: Math.round(((new Date(o.pickupDeadline) - Date.now()) / 3.6e6) * 100) / 100, ...extra };
}
module.exports = { donationDTO, toObj };
