const config = require('./config');
const { connectDB } = require('./config/db');
const { createApp } = require('./app');
const { expireOverdue } = require('./services/lifecycle');
const { refreshActive } = require('./services/priorityService');

async function main() {
  config.assertSecrets();
  await connectDB();
  // Make sure indexes (e.g. unique email, unique open request key) exist before serving traffic.
  await Promise.all(Object.values(require('mongoose').models).map((m) => m.init().catch((e) => console.warn('index init:', m.modelName, e.message))));
  const app = createApp();
  const server = app.listen(config.port, () => console.log(`Smart Food Waste server: http://localhost:${config.port}  (ML service: ${config.ml.url})`));

  // Periodic maintenance: expire overdue donations and keep priority snapshots fresh as time passes.
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return; busy = true;
    try { await expireOverdue(); await refreshActive({ olderThanMinutes: config.riskRefreshMinutes }); }
    catch (e) { console.error('maintenance error:', e.message); } finally { busy = false; }
  }, config.maintenanceIntervalSec * 1000);
  timer.unref();
  expireOverdue().catch((e) => console.error(e.message));
  const stop = () => { clearInterval(timer); server.close(() => process.exit(0)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
main().catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });
