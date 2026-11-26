const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const env = process.env;
const isProd = env.NODE_ENV === 'production';

const config = {
  isProd,
  port: parseInt(env.PORT || '5000', 10),
  mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_food_waste',
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN || '12h',
  corsOrigins: (env.CORS_ORIGINS || 'http://localhost:5000,http://127.0.0.1:5000,http://localhost:5500,http://127.0.0.1:5500')
    .split(',').map((s) => s.trim()).filter(Boolean),
  ml: {
    url: (env.ML_SERVICE_URL || 'http://127.0.0.1:5001').replace(/\/$/, ''),
    apiKey: env.ML_API_KEY || '',
    timeoutMs: parseInt(env.ML_TIMEOUT_MS || '4000', 10),
  },
  mail: {
    host: env.SMTP_HOST || '',
    port: parseInt(env.SMTP_PORT || '587', 10),
    secure: env.SMTP_SECURE === 'true',            // true for port 465, false (STARTTLS) for 587
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || 'Smart Food Waste <no-reply@smartfoodwaste.local>',
    allowSelfSigned: env.SMTP_ALLOW_SELF_SIGNED === 'true',
  },
  otp: {
    ttlMinutes: parseInt(env.OTP_TTL_MINUTES || '10', 10),
    resendSeconds: parseInt(env.OTP_RESEND_SECONDS || '60', 10),
    maxAttempts: parseInt(env.OTP_MAX_ATTEMPTS || '5', 10),
    // Local demo convenience only: when SMTP is NOT configured and this is true, the API also returns the OTP so it can be
    // shown on the page. It is never returned when SMTP is configured or when NODE_ENV=production.
    devMode: env.OTP_DEV_MODE === 'true' && !isProd,
  },
  uploadDir: path.resolve(__dirname, '..', env.UPLOAD_DIR || 'uploads'),
  maxImageMb: parseInt(env.MAX_IMAGE_MB || '2', 10),
  maintenanceIntervalSec: parseInt(env.MAINTENANCE_INTERVAL_SEC || '60', 10),
  riskRefreshMinutes: parseInt(env.RISK_REFRESH_MINUTES || '5', 10),
  matchRadiusKm: parseFloat(env.MATCH_RADIUS_KM || '25'),
  frontendDir: path.resolve(__dirname, '..', '..', 'frontend'),
};

config.assertSecrets = () => {
  const s = config.jwtSecret;
  if (!s || s.length < 32 || /change[-_ ]?me/i.test(s)) {
    throw new Error('JWT_SECRET must be set in .env to a random string of at least 32 characters (see .env.example).');
  }
};

module.exports = config;
