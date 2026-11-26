const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./config');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], styleSrcAttr: ["'unsafe-inline'"],
    fontSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin(origin, cb) { if (!origin || config.corsOrigins.includes(origin)) return cb(null, true); cb(null, false); }, credentials: false }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/uploads', express.static(config.uploadDir, { index: false, dotfiles: 'deny', setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
  app.use('/api', routes);
  app.use('/api', notFound);
  app.use(express.static(config.frontendDir, { extensions: ['html'] }));
  app.use(errorHandler);
  return app;
}
module.exports = { createApp };
