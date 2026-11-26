const { HttpError } = require('./httpError');
const mongoose = require('mongoose');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function str(v, { min = 0, max = 500, field = 'value', required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(422, `${field} is required`, [{ field, message: 'required' }]);
    return undefined;
  }
  if (typeof v !== 'string') throw new HttpError(422, `${field} must be text`, [{ field, message: 'must be text' }]);
  const s = v.trim();
  if (s.length < min || s.length > max) {
    throw new HttpError(422, `${field} must be ${min}-${max} characters`, [{ field, message: `must be ${min}-${max} characters` }]);
  }
  return s;
}
function num(v, { min = -Infinity, max = Infinity, field = 'value', required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(422, `${field} is required`, [{ field, message: 'required' }]);
    return undefined;
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new HttpError(422, `${field} must be a number between ${min} and ${max}`, [{ field, message: `must be a number between ${min} and ${max}` }]);
  }
  return n;
}
function oneOf(v, list, field, required = true) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(422, `${field} is required`, [{ field, message: 'required' }]);
    return undefined;
  }
  if (!list.includes(v)) throw new HttpError(422, `${field} must be one of: ${list.join(', ')}`, [{ field, message: 'invalid value', allowed: list }]);
  return v;
}
function date(v, field, required = true) {
  if (!v) { if (required) throw new HttpError(422, `${field} is required`, [{ field, message: 'required' }]); return undefined; }
  const d = new Date(v);
  if (isNaN(d.getTime())) throw new HttpError(422, `${field} is not a valid date`, [{ field, message: 'invalid date' }]);
  return d;
}
function email(v) {
  const s = str(v, { max: 254, field: 'email', required: true }).toLowerCase();
  if (!EMAIL.test(s)) throw new HttpError(422, 'email is not valid', [{ field: 'email', message: 'invalid email' }]);
  return s;
}
function password(v) {
  if (typeof v !== 'string' || v.length < 8 || v.length > 72 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) {
    throw new HttpError(422, 'Password must be 8-72 characters and include a letter and a number', [{ field: 'password', message: 'weak password' }]);
  }
  return v;
}
function objectId(v, field = 'id') {
  if (!mongoose.isValidObjectId(v) || String(v).length !== 24) throw new HttpError(400, `Invalid ${field}`);
  return String(v);
}
function stringArray(v, allowed, field) {
  if (v === undefined) return undefined;
  const arr = Array.isArray(v) ? v : [v];
  for (const a of arr) if (!allowed.includes(a)) throw new HttpError(422, `${field} contains an invalid value`, [{ field, message: 'invalid value', allowed }]);
  return [...new Set(arr)];
}
module.exports = { str, num, oneOf, date, email, password, objectId, stringArray };
