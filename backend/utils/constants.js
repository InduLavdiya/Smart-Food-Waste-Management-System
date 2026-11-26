// Values mirror the categories in the ML training data (ml/models/model_meta.json).
module.exports = {
  ROLES: ['donor', 'receiver', 'admin'],
  DONOR_TYPES: ['Caterer', 'Hostel', 'Hotel', 'Household', 'Restaurant', 'Supermarket'],
  FOOD_CATEGORIES: ['Bakery', 'Biryani', 'Bread', 'Cooked Meals', 'Dairy', 'Fruits', 'Packaged Food', 'Rice', 'Vegetables'],
  STORAGE: ['Frozen', 'Refrigerated', 'Room Temperature'],
  ALLERGENS: ['None specified', 'Check package label', 'Contains gluten', 'Contains gluten/egg', 'Contains milk',
    'May contain dairy', 'May contain dairy/gluten'],
  ORG_TYPES: ['NGO', 'Food Bank', 'Shelter', 'Community Organization', 'Orphanage', 'Old Age Home'],
  DONATION_STATUS: ['Available', 'Requested', 'Accepted', 'Picked Up', 'Completed', 'Rejected', 'Cancelled', 'Expired'],
  REQUEST_STATUS: ['Pending', 'Accepted', 'Rejected', 'Cancelled', 'Picked Up', 'Completed', 'Expired'],
  VERIFICATION: ['pending', 'verified', 'rejected'],
  ACTIVE_DONATION_STATUS: ['Available', 'Requested', 'Accepted'],
  // Approximate city centroids (lat,lng) used ONLY as an offline fallback when no coordinates are given.
  CITY_COORDS: {
    Hyderabad: [17.385, 78.4867], Secunderabad: [17.4399, 78.4983], Warangal: [17.9689, 79.5941],
    Hanamkonda: [18.0072, 79.5581], Karimnagar: [18.4386, 79.1288], Khammam: [17.2473, 80.1514],
    Nizamabad: [18.6725, 78.0941], Mahbubnagar: [16.7488, 77.9855],
  },
};
