const express = require('express');
const rateLimit = require('express-rate-limit');
const { authenticate, requireRole } = require('../middleware/auth');
const { uploadImages, verifyImages } = require('../middleware/upload');
const auth = require('../controllers/authController');
const org = require('../controllers/organizationController');
const don = require('../controllers/donationController');
const reqC = require('../controllers/requestController');
const note = require('../controllers/notificationController');
const admin = require('../controllers/adminController');
const C = require('../utils/constants');
const ml = require('../services/mlClient');

const r = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: parseInt(process.env.AUTH_RATE_LIMIT || '50', 10), standardHeaders: true, legacyHeaders: false,
  message: { error: { message: 'Too many attempts. Please try again later.' } } });

r.get('/health', async (_req, res) => res.json({ status: 'ok', ml: await ml.health() }));
r.get('/meta', (_req, res) => res.json({ donorTypes: C.DONOR_TYPES, categories: C.FOOD_CATEGORIES, storage: C.STORAGE, allergens: C.ALLERGENS, orgTypes: C.ORG_TYPES, cities: Object.keys(C.CITY_COORDS) }));

// auth
r.post('/auth/register', authLimiter, auth.register);
r.post('/auth/login', authLimiter, auth.login);
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: parseInt(process.env.OTP_RATE_LIMIT || process.env.AUTH_RATE_LIMIT || '20', 10), standardHeaders: true, legacyHeaders: false,
  message: { error: { message: 'Too many attempts. Please try again later.' } } });
r.post('/auth/forgot-password', otpLimiter, auth.forgotPassword);
r.post('/auth/reset-password', otpLimiter, auth.resetPassword);
r.get('/auth/me', authenticate, auth.me);
r.put('/auth/me', authenticate, auth.updateMe);
r.put('/auth/password', authenticate, authLimiter, auth.changePassword);

// receiver organization
r.get('/organization/me', authenticate, requireRole('receiver'), org.getMine);
r.put('/organization/me', authenticate, requireRole('receiver'), org.updateMine);

// donations
r.post('/donations', authenticate, requireRole('donor'), uploadImages, verifyImages, don.create);
r.get('/donations/mine', authenticate, requireRole('donor'), don.mine);
r.get('/donations/nearby', authenticate, requireRole('receiver'), don.nearby);
r.get('/donations', authenticate, requireRole('receiver', 'admin'), don.browse);
r.get('/donations/:id', authenticate, requireRole('donor', 'receiver', 'admin'), don.getOne);
r.put('/donations/:id', authenticate, requireRole('donor'), uploadImages, verifyImages, don.update);
r.post('/donations/:id/cancel', authenticate, requireRole('donor'), don.cancel);
r.post('/donations/:id/recalculate', authenticate, requireRole('donor', 'admin'), don.recalculate);
r.get('/donations/:id/requests', authenticate, requireRole('donor', 'admin'), don.requestsFor);

// pickup requests
r.post('/requests', authenticate, requireRole('receiver'), reqC.create);
r.get('/requests/mine', authenticate, requireRole('receiver'), reqC.mine);
r.get('/requests/incoming', authenticate, requireRole('donor'), reqC.incoming);
r.post('/requests/:id/accept', authenticate, requireRole('donor'), reqC.accept);
r.post('/requests/:id/reject', authenticate, requireRole('donor'), reqC.reject);
r.post('/requests/:id/cancel', authenticate, requireRole('receiver'), reqC.cancel);
r.post('/requests/:id/pickup', authenticate, requireRole('receiver'), reqC.markPickedUp);
r.post('/requests/:id/complete', authenticate, requireRole('receiver', 'donor'), reqC.markCompleted);

// notifications
r.get('/notifications', authenticate, note.list);
r.post('/notifications/read-all', authenticate, note.readAll);
r.post('/notifications/:id/read', authenticate, note.read);

// admin
const a = express.Router();
a.use(authenticate, requireRole('admin'));
a.get('/stats', admin.stats);
a.get('/users', admin.users);
a.post('/users/:id/status', admin.setUserStatus);
a.get('/organizations', admin.orgs);
a.post('/organizations/:id/verify', admin.verifyOrg('verified'));
a.post('/organizations/:id/reject', admin.verifyOrg('rejected'));
a.get('/donations', admin.donations);
a.get('/high-risk', admin.highRisk);
a.get('/expired', admin.expired);
a.get('/requests', admin.requests);
a.post('/donations/:id/remove', admin.removeDonation);
a.get('/analytics', admin.analytics);
a.get('/engine-config', admin.engineConfig);
r.use('/admin', a);

module.exports = r;
