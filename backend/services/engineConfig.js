// Exposes the engine's prototype thresholds to the admin UI (read-only), sourced from the Python service when reachable.
const config = require('../config');
async function getDefaultConfig() {
  try {
    const r = await fetch(config.ml.url + '/priority/config', { headers: config.ml.apiKey ? { 'X-API-Key': config.ml.apiKey } : {}, signal: AbortSignal.timeout(config.ml.timeoutMs) });
    if (r.ok) return { source: 'ml-service', ...(await r.json()) };
  } catch { /* fall through */ }
  return { source: 'unavailable', note: 'ML service unreachable; see ml/priority_engine.py DEFAULT_CONFIG' };
}
module.exports = { getDefaultConfig };
