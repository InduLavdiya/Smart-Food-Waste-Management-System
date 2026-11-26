const mongoose = require('mongoose');
const config = require('../config');
const { HttpError } = require('../utils/httpError');

function notFound(req, res) { res.status(404).json({ error: { message: `Route not found: ${req.method} ${req.originalUrl}` } }); }

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: { message: err.message, details: err.details } });
  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(422).json({ error: { message: 'Validation failed', details: Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })) } });
  }
  if (err.code === 11000) return res.status(409).json({ error: { message: 'A record with these details already exists' } });
  if (err.name === 'MulterError') return res.status(422).json({ error: { message: err.code === 'LIMIT_FILE_SIZE' ? `Image too large (max ${config.maxImageMb} MB)` : err.message } });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { message: 'Malformed JSON body' } });
  console.error(err);
  res.status(500).json({ error: { message: 'Internal server error' } });   // never leak stack traces/internals
}
module.exports = { notFound, errorHandler };
