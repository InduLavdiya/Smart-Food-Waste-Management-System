const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');
const { HttpError, wrap } = require('../utils/httpError');

const signToken = (user) => jwt.sign({ sub: String(user._id), role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });

const authenticate = wrap(async (req, _res, next) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required');
  let payload;
  try { payload = jwt.verify(h.slice(7), config.jwtSecret); } catch { throw new HttpError(401, 'Invalid or expired token'); }
  const user = await User.findById(payload.sub);
  if (!user) throw new HttpError(401, 'Account no longer exists');
  if (user.status !== 'active') throw new HttpError(403, 'This account has been suspended');
  // a password reset (forgot-password OTP) revokes every token issued before it
  if (user.passwordChangedAt && payload.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) throw new HttpError(401, 'Your password was changed. Please log in again.');
  req.user = user;           // role always comes from the DB, never from the token alone
  next();
});

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, 'You do not have permission to perform this action'));
  next();
};
module.exports = { authenticate, requireRole, signToken };
