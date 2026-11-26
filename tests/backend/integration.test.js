/**
 * End-to-end API tests: Express + Mongoose + MongoDB + the Python ML service.
 * Requirements: MongoDB reachable at TEST_MONGODB_URI (default mongodb://127.0.0.1:27017/sfw_integration_test)
 *               and the ML service running at ML_SERVICE_URL (default http://127.0.0.1:5001).
 * The test database is DROPPED at start - never point TEST_MONGODB_URI at real data.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-0123456789abcdef0123456789abcdef';
process.env.AUTH_RATE_LIMIT = '10000';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const B = path.join(__dirname, '..', '..', 'backend');
const mongoose = require(B + '/node_modules/mongoose');
const bcrypt = require(B + '/node_modules/bcryptjs');
const config = require(B + '/config');
const { createApp } = require(B + '/app');
const User = require(B + '/models/User');
const Donation = require(B + '/models/Donation');
const PickupRequest = require(B + '/models/PickupRequest');
const { expireOverdue } = require(B + '/services/lifecycle');

const H = 3.6e6;
let server, base;
const tok = {}; const ids = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function api(method, url, { token, body, form } = {}) {
  const headers = {}; let payload;
  if (token) headers.Authorization = 'Bearer ' + token;
  if (form) payload = form; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + '/api' + url, { method, headers, body: payload });
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}
const donationBody = (o = {}) => ({ foodName: 'Test Biryani', category: 'Biryani', quantityKg: 100, pickupDeadline: new Date(Date.now() + 0.75 * H).toISOString(),
  storageCondition: 'Refrigerated', perishable: true, address: '1 Test Rd', city: 'Hyderabad', allergenInfo: 'None specified', ...o });
const reg = (o) => api('POST', '/auth/register', { body: { password: 'Passw0rd!x', city: 'Hyderabad', address: '1 Test Rd', ...o } });
const orgReg = (name, cap) => ({ role: 'receiver', name, email: `${name.toLowerCase().replace(/\W/g, '')}@t.local`, orgName: name + ' Org', orgType: 'NGO', capacityKg: cap,
  acceptedCategories: ['Biryani', 'Bread', 'Rice', 'Cooked Meals'], storageCapabilities: ['Refrigerated'] });

before(async () => {
  config.ml.url = process.env.ML_SERVICE_URL || 'http://127.0.0.1:5001';
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/sfw_integration_test');
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await User.create({ name: 'Admin', email: 'admin@t.local', role: 'admin', passwordHash: await bcrypt.hash('Admin@12345', 4) });
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('health & ML service', () => {
  it('API health reports ML service reachable', async () => {
    const r = await api('GET', '/health'); assert.equal(r.status, 200); assert.equal(r.data.ml.ok, true);
  });
});

describe('registration, login, auth', () => {
  it('registers donor, 3 receivers; returns JWT and no password hash', async () => {
    let r = await reg({ role: 'donor', name: 'Donor A', email: 'donora@t.local', donorType: 'Restaurant' });
    assert.equal(r.status, 201); assert.ok(r.data.token); assert.equal(r.data.user.passwordHash, undefined); tok.donorA = r.data.token; ids.donorA = r.data.user._id;
    r = await reg({ role: 'donor', name: 'Donor B', email: 'donorb@t.local', donorType: 'Hostel' }); tok.donorB = r.data.token;
    for (const [k, n, c] of [['r1', 'Recv One', 40], ['r2', 'Recv Two', 60], ['r3', 'Recv Three', 40]]) {
      r = await reg(orgReg(n, c)); assert.equal(r.status, 201); assert.equal(r.data.organization.verificationStatus, 'pending'); tok[k] = r.data.token; ids[k] = r.data.user._id; ids[k + 'org'] = r.data.organization._id;
    }
  });
  it('stores password hashed with bcrypt', async () => {
    const u = await User.findOne({ email: 'donora@t.local' }).select('+passwordHash'); assert.match(u.passwordHash, /^\$2[aby]\$/);
  });
  it('rejects duplicate email (409), weak password (422), bad role (422), admin self-registration (422)', async () => {
    assert.equal((await reg({ role: 'donor', name: 'X Y', email: 'donora@t.local', donorType: 'Hotel' })).status, 409);
    assert.equal((await api('POST', '/auth/register', { body: { role: 'donor', name: 'X Y', email: 'w@t.local', password: 'short', city: 'Hyderabad', donorType: 'Hotel' } })).status, 422);
    assert.equal((await reg({ role: 'admin', name: 'Evil', email: 'evil@t.local' })).status, 422);
  });
  it('login works; wrong password and unknown email give the same 401', async () => {
    const ok = await api('POST', '/auth/login', { body: { email: 'donora@t.local', password: 'Passw0rd!x' } }); assert.equal(ok.status, 200);
    const bad = await api('POST', '/auth/login', { body: { email: 'donora@t.local', password: 'nope-nope1' } });
    const unk = await api('POST', '/auth/login', { body: { email: 'ghost@t.local', password: 'nope-nope1' } });
    assert.equal(bad.status, 401); assert.equal(unk.status, 401); assert.equal(bad.data.error.message, unk.data.error.message);
  });
  it('admin logs in', async () => { const r = await api('POST', '/auth/login', { body: { email: 'admin@t.local', password: 'Admin@12345' } }); assert.equal(r.status, 200); tok.admin = r.data.token; });
  it('protected routes need a valid token', async () => {
    assert.equal((await api('GET', '/auth/me')).status, 401);
    assert.equal((await api('GET', '/auth/me', { token: 'garbage' })).status, 401);
    assert.equal((await api('GET', '/auth/me', { token: tok.donorA })).status, 200);
  });
});

describe('role-based access control', () => {
  it('donor cannot browse donations / admin routes; receiver cannot create donations; non-admin gets 403 on admin API', async () => {
    assert.equal((await api('GET', '/donations', { token: tok.donorA })).status, 403);
    assert.equal((await api('GET', '/admin/stats', { token: tok.donorA })).status, 403);
    assert.equal((await api('GET', '/admin/stats', { token: tok.r1 })).status, 403);
    assert.equal((await api('GET', '/admin/stats')).status, 401);
    const form = new FormData(); Object.entries(donationBody()).forEach(([k, v]) => form.append(k, v));
    assert.equal((await api('POST', '/donations', { token: tok.r1, form })).status, 403);
  });
});

describe('NGO verification', () => {
  it('unverified receiver cannot request a donation', async () => {
    const d = await Donation.create({ donor: ids.donorA, foodName: 'x food', category: 'Rice', quantityKg: 10, remainingQuantityKg: 10, availableFrom: new Date(), pickupDeadline: new Date(Date.now() + 5 * H), storageCondition: 'Room Temperature', perishable: false, location: { address: 'a', city: 'Hyderabad' } });
    const r = await api('POST', '/requests', { token: tok.r1, body: { donationId: String(d._id), quantityKg: 5 } });
    assert.equal(r.status, 403); assert.match(r.data.error.message, /verified/); await Donation.deleteOne({ _id: d._id });
  });
  it('admin sees pending orgs; rejection requires a reason; verify/reject work', async () => {
    const list = await api('GET', '/admin/organizations?status=pending', { token: tok.admin }); assert.equal(list.data.organizations.length, 3);
    assert.equal((await api('POST', `/admin/organizations/${ids.r3org}/reject`, { token: tok.admin, body: {} })).status, 422);
    assert.equal((await api('POST', `/admin/organizations/${ids.r1org}/verify`, { token: tok.admin, body: {} })).status, 200);
    assert.equal((await api('POST', `/admin/organizations/${ids.r2org}/verify`, { token: tok.admin, body: {} })).status, 200);
    assert.equal((await api('POST', `/admin/organizations/${ids.r3org}/reject`, { token: tok.admin, body: { note: 'Docs unclear' } })).status, 200);
    const me = await api('GET', '/auth/me', { token: tok.r3 }); assert.equal(me.data.organization.verificationStatus, 'rejected');
    const n = await api('GET', '/notifications', { token: tok.r1 }); assert.ok(n.data.notifications.some((x) => x.type === 'org_verified'));
  });
});

describe('donation creation & validation', () => {
  it('validates input server-side', async () => {
    const post = (o) => { const f = new FormData(); Object.entries(donationBody(o)).forEach(([k, v]) => f.append(k, v)); return api('POST', '/donations', { token: tok.donorA, form: f }); };
    assert.equal((await post({ pickupDeadline: new Date(Date.now() - H).toISOString() })).status, 422);
    assert.equal((await post({ pickupDeadline: new Date(Date.now() + 100 * H).toISOString() })).status, 422);
    assert.equal((await post({ quantityKg: -5 })).status, 422);
    assert.equal((await post({ category: 'Pizza' })).status, 422);
    assert.equal((await post({ foodName: '' })).status, 422);
  });
  it('creates the spec-style donation (100 kg, 45 min) with image, ML risk and URGENT recommendation with reasons', async () => {
    const f = new FormData(); Object.entries(donationBody()).forEach(([k, v]) => f.append(k, v)); f.append('images', new Blob([PNG], { type: 'image/png' }), 'x.png');
    const r = await api('POST', '/donations', { token: tok.donorA, form: f });
    assert.equal(r.status, 201, JSON.stringify(r.data)); const d = r.data.donation; ids.big = d._id;
    assert.equal(d.status, 'Available'); assert.equal(d.images.length, 1); assert.match(d.images[0], /^\/uploads\/[a-f0-9]{32}\.png$/);
    assert.equal(d.risk.source, 'ml-service'); assert.ok(d.risk.probability >= 0 && d.risk.probability <= 1); assert.ok(['Low', 'Medium', 'High'].includes(d.risk.level));
    assert.equal(d.priority.level, 'High'); assert.equal(d.priority.urgent, true);
    assert.match(d.priority.recommendedAction, /^URGENT/); assert.match(d.priority.recommendedAction, /splitting/i);   // largest of the 2 receivers (60 kg) < 100 kg
    assert.ok(d.priority.reasons.length >= 3);
    assert.equal(d.priority.context.suitableReceiverCount, 2); assert.equal(d.priority.context.maxReceiverCapacityKg, 60);
  });
  it('uploaded image is served and non-images are rejected', async () => {
    const d = (await api('GET', `/donations/${ids.big}`, { token: tok.donorA })).data.donation;
    const img = await fetch(base + d.images[0]); assert.equal(img.status, 200); assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
    const f = new FormData(); Object.entries(donationBody()).forEach(([k, v]) => f.append(k, v)); f.append('images', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
    assert.equal((await api('POST', '/donations', { token: tok.donorA, form: f })).status, 422);
    const g = new FormData(); Object.entries(donationBody()).forEach(([k, v]) => g.append(k, v)); g.append('images', new Blob(['hello'], { type: 'text/html' }), 'a.html');
    assert.equal((await api('POST', '/donations', { token: tok.donorA, form: g })).status, 422);
  });
  it('donor lists only own donations; other donor cannot open it', async () => {
    assert.equal((await api('GET', '/donations/mine', { token: tok.donorA })).data.donations.length, 1);
    assert.equal((await api('GET', '/donations/mine', { token: tok.donorB })).data.donations.length, 0);
    assert.equal((await api('GET', `/donations/${ids.big}`, { token: tok.donorB })).status, 403);
  });
});

describe('receiver browsing', () => {
  it('lists, searches and filters donations; urgent first; includes match info', async () => {
    let r = await api('GET', '/donations', { token: tok.r1 }); assert.equal(r.status, 200); assert.equal(r.data.donations.length, 1); assert.equal(r.data.donations[0].match.ok, true);
    assert.equal((await api('GET', '/donations?q=biryani', { token: tok.r1 })).data.donations.length, 1);
    assert.equal((await api('GET', '/donations?q=zzz', { token: tok.r1 })).data.donations.length, 0);
    assert.equal((await api('GET', '/donations?category=Rice', { token: tok.r1 })).data.donations.length, 0);
    assert.equal((await api('GET', '/donations?urgent=true', { token: tok.r1 })).data.donations.length, 1);
    assert.equal((await api('GET', '/donations?category=Pizza', { token: tok.r1 })).status, 422);
    r = await api('GET', '/donations/nearby', { token: tok.r1 }); assert.equal(r.data.donations.length, 1); assert.ok(r.data.donations[0].match.distanceKm > 0);
  });
  it('regex injection in search is escaped', async () => { assert.equal((await api('GET', '/donations?q=.*', { token: tok.r1 })).status, 200); });
});

describe('pickup requests, accept/reject, concurrency', () => {
  it('rejects requests above receiver capacity or remaining quantity; accepts valid; blocks duplicate open request', async () => {
    assert.equal((await api('POST', '/requests', { token: tok.r1, body: { donationId: ids.big, quantityKg: 90 } })).status, 422);
    let r = await api('POST', '/requests', { token: tok.r1, body: { donationId: ids.big, quantityKg: 40, message: 'we can come' } });
    assert.equal(r.status, 201); ids.req1 = r.data.request._id;
    assert.equal((await api('POST', '/requests', { token: tok.r1, body: { donationId: ids.big, quantityKg: 10 } })).status, 409);
    const d = (await api('GET', `/donations/${ids.big}`, { token: tok.donorA })).data.donation; assert.equal(d.status, 'Requested');
  });
  it('rejected receiver (r3) cannot request', async () => { assert.equal((await api('POST', '/requests', { token: tok.r3, body: { donationId: ids.big, quantityKg: 5 } })).status, 403); });
  it('only the owning donor can accept/reject; receivers cannot', async () => {
    assert.equal((await api('POST', `/requests/${ids.req1}/accept`, { token: tok.donorB })).status, 403);
    assert.equal((await api('POST', `/requests/${ids.req1}/accept`, { token: tok.r1 })).status, 403);
  });
  it('contact details hidden until accepted', async () => {
    const r = await api('GET', '/requests/incoming', { token: tok.donorA }); assert.equal(r.data.requests[0].receiver.phone, undefined);
  });
  it('donor accepts: quantity allocated, donation Accepted, contact details revealed, priority recalculated', async () => {
    const r = await api('POST', `/requests/${ids.req1}/accept`, { token: tok.donorA, body: { note: 'ok' } }); assert.equal(r.status, 200); assert.equal(r.data.request.status, 'Accepted');
    const d = (await api('GET', `/donations/${ids.big}`, { token: tok.donorA })).data.donation;
    assert.equal(d.status, 'Accepted'); assert.equal(d.remainingQuantityKg, 60);
    assert.equal(d.priority.context.hoursRemaining <= 0.75, true);
    assert.equal((await api('POST', `/requests/${ids.req1}/accept`, { token: tok.donorA })).status, 409);   // double-accept blocked
    const mine = await api('GET', '/requests/mine', { token: tok.r1 }); assert.ok(mine.data.requests[0].donor.name);
  });
  it('second receiver requests the remainder; donor rejects; request closes and donation stays open for others', async () => {
    const r = await api('POST', '/requests', { token: tok.r2, body: { donationId: ids.big, quantityKg: 60 } }); assert.equal(r.status, 201);
    const rej = await api('POST', `/requests/${r.data.request._id}/reject`, { token: tok.donorA, body: { note: 'sorry' } }); assert.equal(rej.data.request.status, 'Rejected');
    assert.equal((await api('POST', `/requests/${r.data.request._id}/accept`, { token: tok.donorA })).status, 409);   // cannot accept a rejected request
    const d = (await api('GET', `/donations/${ids.big}`, { token: tok.donorA })).data.donation; assert.equal(d.status, 'Accepted'); assert.equal(d.remainingQuantityKg, 60);
    const again = await api('POST', '/requests', { token: tok.r2, body: { donationId: ids.big, quantityKg: 20 } }); assert.equal(again.status, 201);   // rejected request frees the slot
    ids.req2 = again.data.request._id;
  });
  it('CONCURRENCY: two requests that together exceed the remaining quantity - only one accept wins', async () => {
    const f = new FormData(); Object.entries(donationBody({ quantityKg: 50, foodName: 'Race Rice', category: 'Rice', pickupDeadline: new Date(Date.now() + 5 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const don = (await api('POST', '/donations', { token: tok.donorB, form: f })).data.donation;
    const a = (await api('POST', '/requests', { token: tok.r1, body: { donationId: don._id, quantityKg: 40 } })).data.request;
    const b = (await api('POST', '/requests', { token: tok.r2, body: { donationId: don._id, quantityKg: 40 } })).data.request;
    const results = await Promise.all([api('POST', `/requests/${a._id}/accept`, { token: tok.donorB }), api('POST', `/requests/${b._id}/accept`, { token: tok.donorB })]);
    const codes = results.map((x) => x.status).sort(); assert.deepEqual(codes, [200, 409]);
    const fresh = await Donation.findById(don._id); assert.equal(fresh.remainingQuantityKg, 10);
    const accepted = await PickupRequest.countDocuments({ donation: don._id, status: 'Accepted' }); assert.equal(accepted, 1);
  });
  it('CONCURRENCY: 8 parallel accepts of the SAME request succeed exactly once', async () => {
    const f = new FormData(); Object.entries(donationBody({ quantityKg: 30, foodName: 'Race Bread', category: 'Bread', storageCondition: 'Room Temperature', perishable: false, pickupDeadline: new Date(Date.now() + 5 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const don = (await api('POST', '/donations', { token: tok.donorB, form: f })).data.donation;
    const q = (await api('POST', '/requests', { token: tok.r1, body: { donationId: don._id, quantityKg: 30 } })).data.request;
    const rs = await Promise.all(Array.from({ length: 8 }, () => api('POST', `/requests/${q._id}/accept`, { token: tok.donorB })));
    assert.equal(rs.filter((x) => x.status === 200).length, 1); assert.equal((await Donation.findById(don._id)).remainingQuantityKg, 0);
  });
});

describe('collection status flow', () => {
  it('only the owning receiver can mark picked up; flow Accepted -> Picked Up -> Completed updates donation status', async () => {
    const f = new FormData(); Object.entries(donationBody({ quantityKg: 30, foodName: 'Flow Rice', category: 'Rice', storageCondition: 'Room Temperature', perishable: false, pickupDeadline: new Date(Date.now() + 5 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const don = (await api('POST', '/donations', { token: tok.donorA, form: f })).data.donation;
    const q = (await api('POST', '/requests', { token: tok.r2, body: { donationId: don._id, quantityKg: 30 } })).data.request;
    assert.equal((await api('POST', `/requests/${q._id}/pickup`, { token: tok.r2 })).status, 409);        // not accepted yet
    await api('POST', `/requests/${q._id}/accept`, { token: tok.donorA });
    assert.equal((await api('POST', `/requests/${q._id}/pickup`, { token: tok.r1 })).status, 403);        // wrong receiver
    assert.equal((await api('POST', `/requests/${q._id}/pickup`, { token: tok.donorA })).status, 403);    // donor cannot mark pickup
    assert.equal((await api('POST', `/requests/${q._id}/complete`, { token: tok.r2 })).status, 409);      // cannot skip Picked Up
    assert.equal((await api('POST', `/requests/${q._id}/pickup`, { token: tok.r2 })).status, 200);
    assert.equal((await Donation.findById(don._id)).status, 'Picked Up');
    assert.equal((await api('POST', `/requests/${q._id}/complete`, { token: tok.r1 })).status, 403);
    assert.equal((await api('POST', `/requests/${q._id}/complete`, { token: tok.r2 })).status, 200);
    assert.equal((await Donation.findById(don._id)).status, 'Completed');
    assert.equal((await api('POST', `/donations/${don._id}/cancel`, { token: tok.donorA })).status, 409);  // collected food can't be cancelled
    const hist = await api('GET', '/requests/mine?status=Completed', { token: tok.r2 }); assert.equal(hist.data.requests.length, 1);
  });
  it('cancelling an accepted request returns its quantity to the donation', async () => {
    const before = (await Donation.findById(ids.big)).remainingQuantityKg;
    const q = await api('POST', `/requests/${ids.req2}/accept`, { token: tok.donorA }); assert.equal(q.status, 200);
    assert.equal((await Donation.findById(ids.big)).remainingQuantityKg, before - 20);
    assert.equal((await api('POST', `/requests/${ids.req2}/cancel`, { token: tok.r2 })).status, 200);
    assert.equal((await Donation.findById(ids.big)).remainingQuantityKg, before);
  });
});

describe('expiry handling', () => {
  it('overdue donations become Expired, pending requests expire, priority says do not pick up, and no new requests allowed', async () => {
    const d = await Donation.create({ donor: ids.donorA, foodName: 'Stale Rice', category: 'Rice', quantityKg: 20, remainingQuantityKg: 20, availableFrom: new Date(Date.now() - 5 * H), pickupDeadline: new Date(Date.now() + 5 * H), storageCondition: 'Room Temperature', perishable: false, location: { address: 'a', city: 'Hyderabad' } });
    const q = (await api('POST', '/requests', { token: tok.r1, body: { donationId: String(d._id), quantityKg: 20 } })).data.request;
    await Donation.updateOne({ _id: d._id }, { $set: { pickupDeadline: new Date(Date.now() - 60000) } });   // time passes
    assert.equal(await expireOverdue(), 1);
    const fresh = await Donation.findById(d._id); assert.equal(fresh.status, 'Expired'); assert.equal(fresh.priority.level, 'Expired'); assert.match(fresh.priority.recommendedAction, /Do not/);
    assert.equal((await PickupRequest.findById(q._id)).status, 'Expired');
    assert.equal((await api('POST', '/requests', { token: tok.r2, body: { donationId: String(d._id), quantityKg: 10 } })).status, 409);
    assert.equal((await api('GET', '/donations', { token: tok.r1 })).data.donations.some((x) => x._id === String(d._id)), false);
    assert.equal((await api('POST', `/requests/${q._id}/accept`, { token: tok.donorA })).status, 409);
    const ex = await api('GET', '/admin/expired', { token: tok.admin }); assert.ok(ex.data.donations.some((x) => x._id === String(d._id)));
  });
  it('expiry happens lazily on API reads too', async () => {
    const d = await Donation.create({ donor: ids.donorA, foodName: 'Lazy Rice', category: 'Rice', quantityKg: 20, remainingQuantityKg: 20, availableFrom: new Date(Date.now() - 5 * H), pickupDeadline: new Date(Date.now() - 1000), storageCondition: 'Room Temperature', perishable: false, location: { address: 'a', city: 'Hyderabad' } });
    const list = await api('GET', '/donations/mine', { token: tok.donorA }); assert.equal(list.data.donations.find((x) => x._id === String(d._id)).status, 'Expired');
  });
});

describe('dynamic priority recalculation', () => {
  it('priority changes when receiver capacity / verification changes', async () => {
    const id = ids.big; await api('POST', `/donations/${id}/recalculate`, { token: tok.donorA });
    let d = (await api('GET', `/donations/${id}`, { token: tok.donorA })).data.donation; assert.equal(d.priority.context.suitableReceiverCount, 2);
    // r2 raises capacity to 200 -> shortfall disappears
    assert.equal((await api('PUT', '/organization/me', { token: tok.r2, body: { capacityKg: 200 } })).status, 200);
    await new Promise((r) => setTimeout(r, 1500));
    d = (await api('GET', `/donations/${id}`, { token: tok.donorA })).data.donation; assert.equal(d.priority.context.maxReceiverCapacityKg, 200);
    assert.doesNotMatch(d.priority.recommendedAction, /splitting/i);
    // admin suspends r2 -> only r1 suitable again
    assert.equal((await api('POST', `/admin/users/${ids.r2}/status`, { token: tok.admin, body: { status: 'suspended' } })).status, 200);
    await new Promise((r) => setTimeout(r, 1500));
    d = (await api('GET', `/donations/${id}`, { token: tok.donorA })).data.donation; assert.equal(d.priority.context.suitableReceiverCount, 1);
    assert.equal((await api('GET', '/auth/me', { token: tok.r2 })).status, 403);   // suspended user is locked out
    await api('POST', `/admin/users/${ids.r2}/status`, { token: tok.admin, body: { status: 'active' } });
  });
  it('no suitable receiver -> recommendation to find/notify eligible receivers', async () => {
    const f = new FormData(); Object.entries(donationBody({ foodName: 'Frozen Dairy', category: 'Dairy', quantityKg: 20, storageCondition: 'Frozen', pickupDeadline: new Date(Date.now() + 5 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const d = (await api('POST', '/donations', { token: tok.donorA, form: f })).data.donation;
    assert.equal(d.priority.context.suitableReceiverCount, 0); assert.match(d.priority.recommendedAction, /notify/i);
  });
  it('low-risk-style donation with ample time/receivers gets non-urgent priority with explanation', async () => {
    const f = new FormData(); Object.entries(donationBody({ foodName: 'Plenty Bread', category: 'Bread', quantityKg: 10, storageCondition: 'Room Temperature', perishable: false, pickupDeadline: new Date(Date.now() + 40 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const d = (await api('POST', '/donations', { token: tok.donorA, form: f })).data.donation;
    assert.equal(d.priority.urgent, false); assert.ok(d.priority.reasons.length > 0);
  });
  it('food-safety hold overrides ML: perishable room-temp food prepared > 4h ago is never recommended for pickup', async () => {
    const f = new FormData(); Object.entries(donationBody({ foodName: 'Old Curry', category: 'Cooked Meals', quantityKg: 10, storageCondition: 'Room Temperature', preparedAt: new Date(Date.now() - 6 * H).toISOString(), pickupDeadline: new Date(Date.now() + 3 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const d = (await api('POST', '/donations', { token: tok.donorA, form: f })).data.donation;
    assert.equal(d.priority.level, 'Safety Hold'); assert.match(d.priority.recommendedAction, /Do not arrange pickup/);
  });
});

describe('donor actions', () => {
  it('donor edits an open donation (re-prediction) and cancels it; request closed and receiver notified', async () => {
    const f = new FormData(); Object.entries(donationBody({ foodName: 'Edit Me', category: 'Bread', quantityKg: 12, storageCondition: 'Room Temperature', perishable: false, pickupDeadline: new Date(Date.now() + 6 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const d = (await api('POST', '/donations', { token: tok.donorB, form: f })).data.donation;
    const g = new FormData(); g.append('quantityKg', '25'); g.append('foodName', 'Edited Bread');
    const u = await api('PUT', `/donations/${d._id}`, { token: tok.donorB, form: g }); assert.equal(u.status, 200); assert.equal(u.data.donation.quantityKg, 25); assert.equal(u.data.donation.remainingQuantityKg, 25);
    assert.equal((await api('PUT', `/donations/${d._id}`, { token: tok.donorA, form: g })).status, 404);
    const q = (await api('POST', '/requests', { token: tok.r1, body: { donationId: d._id, quantityKg: 10 } })).data.request;
    const c = await api('POST', `/donations/${d._id}/cancel`, { token: tok.donorB, body: { reason: 'changed plans' } }); assert.equal(c.data.donation.status, 'Cancelled');
    assert.equal((await PickupRequest.findById(q._id)).status, 'Cancelled');
    assert.ok((await api('GET', '/notifications', { token: tok.r1 })).data.notifications.some((n) => n.type === 'donation_cancelled'));
    assert.equal((await api('POST', '/requests', { token: tok.r2, body: { donationId: d._id, quantityKg: 5 } })).status, 409);
  });
  it('profile update and password change work', async () => {
    assert.equal((await api('PUT', '/auth/me', { token: tok.donorA, body: { name: 'Donor Alpha', phone: '9999999999' } })).data.user.name, 'Donor Alpha');
    assert.equal((await api('PUT', '/auth/password', { token: tok.donorA, body: { currentPassword: 'wrong', newPassword: 'NewPass123' } })).status, 401);
    assert.equal((await api('PUT', '/auth/password', { token: tok.donorA, body: { currentPassword: 'Passw0rd!x', newPassword: 'NewPass123' } })).status, 200);
    assert.equal((await api('POST', '/auth/login', { body: { email: 'donora@t.local', password: 'NewPass123' } })).status, 200);
  });
});

describe('admin dashboard, analytics, moderation', () => {
  it('stats, users, donations, high-risk, requests, analytics, engine config', async () => {
    const s = (await api('GET', '/admin/stats', { token: tok.admin })).data; assert.ok(s.totalDonations >= 8); assert.ok(s.donors === 2); assert.ok(s.completed >= 1); assert.ok(s.expired >= 2);
    assert.ok((await api('GET', '/admin/users?role=receiver', { token: tok.admin })).data.users.length === 3);
    assert.ok((await api('GET', '/admin/users?q=donor', { token: tok.admin })).data.users.length === 2);
    assert.ok((await api('GET', '/admin/donations?status=Completed', { token: tok.admin })).data.donations.length >= 1);
    // an uncatchable (no suitable receiver, 20 min left) donation must appear in the high-risk/urgent list
    const hf = new FormData(); Object.entries(donationBody({ foodName: 'Urgent Frozen Dairy', category: 'Dairy', quantityKg: 20, storageCondition: 'Frozen', pickupDeadline: new Date(Date.now() + 0.4 * H).toISOString() })).forEach(([k, v]) => hf.append(k, v));
    const urgent = (await api('POST', '/donations', { token: tok.donorA, form: hf })).data.donation; assert.equal(urgent.priority.urgent, true);
    const hr = (await api('GET', '/admin/high-risk', { token: tok.admin })).data.donations; assert.ok(hr.some((x) => x._id === urgent._id));
    assert.ok((await api('GET', '/admin/requests', { token: tok.admin })).data.requests.length >= 4);
    const an = (await api('GET', '/admin/analytics', { token: tok.admin })).data; assert.ok(an.byStatus.Completed >= 1); assert.equal(an.perDay.length, 14); assert.ok(an.note);
    const cfg = (await api('GET', '/admin/engine-config', { token: tok.admin })).data; assert.equal(cfg.source, 'ml-service'); assert.ok(cfg.config.urgent_hours);
  });
  it('admin removes an invalid listing with a reason; cannot suspend admins', async () => {
    const f = new FormData(); Object.entries(donationBody({ foodName: 'Spam listing', category: 'Bread', quantityKg: 5, storageCondition: 'Room Temperature', perishable: false, pickupDeadline: new Date(Date.now() + 6 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
    const d = (await api('POST', '/donations', { token: tok.donorB, form: f })).data.donation;
    assert.equal((await api('POST', `/admin/donations/${d._id}/remove`, { token: tok.admin, body: {} })).status, 422);
    const r = await api('POST', `/admin/donations/${d._id}/remove`, { token: tok.admin, body: { reason: 'Not real food' } }); assert.equal(r.data.donation.status, 'Rejected');
    const adminId = (await User.findOne({ role: 'admin' }))._id;
    assert.equal((await api('POST', `/admin/users/${adminId}/status`, { token: tok.admin, body: { status: 'suspended' } })).status, 403);
  });
});

describe('ML-service outage fallback', () => {
  it('donation creation still works with labelled heuristic risk; expiry safety rules still apply', async () => {
    const saved = config.ml.url; config.ml.url = 'http://127.0.0.1:9'; config.ml.timeoutMs = 800;
    try {
      const f = new FormData(); Object.entries(donationBody({ foodName: 'Fallback Biryani', pickupDeadline: new Date(Date.now() + 0.75 * H).toISOString() })).forEach(([k, v]) => f.append(k, v));
      const r = await api('POST', '/donations', { token: tok.donorA, form: f }); assert.equal(r.status, 201);
      assert.equal(r.data.donation.risk.source, 'fallback-heuristic'); assert.ok(r.data.donation.risk.warnings[0]); assert.ok(r.data.donation.priority.recommendedAction);
      assert.ok(r.data.donation.priority.score > 0); assert.ok(['Medium', 'High'].includes(r.data.donation.priority.level));
      const h = await api('GET', '/health'); assert.equal(h.data.ml.ok, false);
    } finally { config.ml.url = saved; config.ml.timeoutMs = 4000; }
  });
});
