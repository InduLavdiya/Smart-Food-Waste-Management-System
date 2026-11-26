/**
 * Seed script.
 *   node database/seed.js                 -> create the initial ADMIN (from ADMIN_EMAIL / ADMIN_PASSWORD in .env)
 *   node database/seed.js --demo          -> also create LOCAL DEMO accounts + demo donations (all flagged isDemo=true)
 *   node database/seed.js --reset-demo    -> delete only records flagged isDemo=true
 *
 * Demo data is FICTIONAL. No real NGOs, donors or donations are represented.
 */
const crypto = require('crypto');
const bcrypt = require('../backend/node_modules/bcryptjs');
const mongoose = require('../backend/node_modules/mongoose');
const config = require('../backend/config');
const { connectDB } = require('../backend/config/db');
const User = require('../backend/models/User');
const Org = require('../backend/models/ReceiverOrganization');
const Donation = require('../backend/models/Donation');
const PickupRequest = require('../backend/models/PickupRequest');
const Notification = require('../backend/models/Notification');
const { refreshDonation } = require('../backend/services/priorityService');

const args = process.argv.slice(2);
const H = 3.6e6;
const rand = () => crypto.randomBytes(9).toString('base64url') + 'a1';

async function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  if (!email) throw new Error('Set ADMIN_EMAIL in .env before seeding the admin account.');
  if (await User.exists({ email })) { console.log(`Admin ${email} already exists - left unchanged.`); return; }
  let pw = process.env.ADMIN_PASSWORD; let generated = false;
  if (!pw) { pw = rand(); generated = true; }
  if (pw.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  await User.create({ name: process.env.ADMIN_NAME || 'System Admin', email, role: 'admin', passwordHash: await bcrypt.hash(pw, 12), location: { city: 'Hyderabad' } });
  console.log(`Admin created: ${email}`);
  if (generated) console.log(`Generated admin password (shown ONCE, save it now): ${pw}`);
}

async function resetDemo() {
  const users = await User.find({ isDemo: true }).select('_id');
  const ids = users.map((u) => u._id);
  const r = await Promise.all([PickupRequest.deleteMany({ isDemo: true }), Donation.deleteMany({ isDemo: true }), Org.deleteMany({ isDemo: true }),
    Notification.deleteMany({ user: { $in: ids } }), User.deleteMany({ isDemo: true })]);
  console.log('Demo records removed:', r.map((x) => x.deletedCount).join(' / '), '(requests/donations/orgs/notifications/users)');
}

async function seedDemo() {
  const pw = process.env.DEMO_PASSWORD || rand();
  const hash = await bcrypt.hash(pw, 10);
  const mk = (o) => User.create({ ...o, passwordHash: hash, isDemo: true });
  const donorA = await mk({ name: 'Demo Restaurant (fictional)', email: 'demo.donor1@example.local', role: 'donor', donorType: 'Restaurant', businessName: 'Demo Spice Kitchen', phone: '9000000001', location: { address: 'Demo Street 1, Banjara Hills', city: 'Hyderabad' } });
  const donorB = await mk({ name: 'Demo Hostel (fictional)', email: 'demo.donor2@example.local', role: 'donor', donorType: 'Hostel', businessName: 'Demo Student Hostel', phone: '9000000002', location: { address: 'Demo Road 2, Hanamkonda', city: 'Hanamkonda' } });
  const mkOrg = async (u, o) => Org.create({ user: u._id, location: u.location, isDemo: true, ...o });
  const rA = await mk({ name: 'Demo NGO A (fictional)', email: 'demo.receiver1@example.local', role: 'receiver', phone: '9000000011', location: { address: 'Demo Lane 3, Ameerpet', city: 'Hyderabad' } });
  const rB = await mk({ name: 'Demo Food Bank B (fictional)', email: 'demo.receiver2@example.local', role: 'receiver', phone: '9000000012', location: { address: 'Demo Lane 4, Secunderabad', city: 'Secunderabad' } });
  const rC = await mk({ name: 'Demo Shelter C (fictional)', email: 'demo.receiver3@example.local', role: 'receiver', phone: '9000000013', location: { address: 'Demo Lane 5, Warangal', city: 'Warangal' } });
  const orgA = await mkOrg(rA, { orgName: 'Demo Helping Hands (fictional NGO)', orgType: 'NGO', registrationNumber: 'DEMO-0001', contactPerson: 'Demo Contact A', capacityKg: 40, acceptedCategories: ['Biryani', 'Cooked Meals', 'Rice', 'Bread', 'Vegetables'], storageCapabilities: ['Refrigerated'], verificationStatus: 'verified', verifiedAt: new Date(), verificationNote: 'Demo account auto-verified by seed script' });
  await mkOrg(rB, { orgName: 'Demo Community Food Bank (fictional)', orgType: 'Food Bank', registrationNumber: 'DEMO-0002', contactPerson: 'Demo Contact B', capacityKg: 150, acceptedCategories: ['Packaged Food', 'Rice', 'Bread', 'Bakery', 'Fruits', 'Vegetables', 'Dairy', 'Cooked Meals'], storageCapabilities: ['Refrigerated', 'Frozen'], verificationStatus: 'verified', verifiedAt: new Date(), verificationNote: 'Demo account auto-verified by seed script' });
  await mkOrg(rC, { orgName: 'Demo Night Shelter (fictional, PENDING)', orgType: 'Shelter', registrationNumber: 'DEMO-0003', contactPerson: 'Demo Contact C', capacityKg: 60, acceptedCategories: ['Cooked Meals', 'Rice'], storageCapabilities: [], verificationStatus: 'pending' });

  const mkD = (donor, o) => Donation.create({ donor: donor._id, remainingQuantityKg: o.quantityKg, availableFrom: new Date(Date.now() - H), allergenInfo: 'None specified', isDemo: true, status: 'Available', ...o });
  const demos = [
    // mirrors the spec example: large quantity, short time, one small suitable receiver
    await mkD(donorA, { foodName: 'Demo: Veg Biryani (large batch)', category: 'Biryani', quantityKg: 100, pickupDeadline: new Date(Date.now() + 0.75 * H), storageCondition: 'Refrigerated', perishable: true, location: { address: 'Demo Street 1, Banjara Hills', city: 'Hyderabad' }, ingredients: 'Rice, vegetables, spices', allergenInfo: 'May contain dairy' }),
    await mkD(donorA, { foodName: 'Demo: Bread loaves', category: 'Bread', quantityKg: 20, pickupDeadline: new Date(Date.now() + 8 * H), storageCondition: 'Room Temperature', perishable: false, location: { address: 'Demo Street 1, Banjara Hills', city: 'Hyderabad' }, allergenInfo: 'Contains gluten' }),
    await mkD(donorB, { foodName: 'Demo: Cooked rice and dal', category: 'Cooked Meals', quantityKg: 35, pickupDeadline: new Date(Date.now() + 2.5 * H), storageCondition: 'Room Temperature', perishable: true, preparedAt: new Date(Date.now() - 1 * H), location: { address: 'Demo Road 2, Hanamkonda', city: 'Hanamkonda' } }),
    await mkD(donorA, { foodName: 'Demo: Packaged biscuits', category: 'Packaged Food', quantityKg: 15, pickupDeadline: new Date(Date.now() + 36 * H), storageCondition: 'Room Temperature', perishable: false, location: { address: 'Demo Street 1, Banjara Hills', city: 'Hyderabad' }, allergenInfo: 'Check package label' }),
  ];
  for (const d of demos) await refreshDonation(d._id);
  console.log('\nLocal DEMO accounts (fictional, created by seed script):');
  console.log(`  password for all demo accounts: ${pw}`);
  ['demo.donor1@example.local (donor)', 'demo.donor2@example.local (donor)', 'demo.receiver1@example.local (receiver, verified)', 'demo.receiver2@example.local (receiver, verified)', 'demo.receiver3@example.local (receiver, PENDING verification)'].forEach((l) => console.log('  ' + l));
}

(async () => {
  try {
    await connectDB();
    await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch(() => {})));
    if (args.includes('--reset-demo')) { await resetDemo(); return; }
    if (args.includes('--demo')) { await resetDemo(); }
    await ensureAdmin();
    if (args.includes('--demo')) await seedDemo();
  } catch (e) { console.error('Seed failed:', e.message); process.exitCode = 1; }
  finally { await mongoose.disconnect(); }
})();
