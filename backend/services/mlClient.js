const config = require('../config');

async function post(path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.ml.timeoutMs);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (config.ml.apiKey) headers['X-API-Key'] = config.ml.apiKey;
    const res = await fetch(config.ml.url + path, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data?.error?.message || `ML service returned ${res.status}`);
      e.status = res.status; e.body = data; throw e;
    }
    return data;
  } finally { clearTimeout(timer); }
}

async function health() {
  try {
    const res = await fetch(config.ml.url + '/health', { signal: AbortSignal.timeout(config.ml.timeoutMs) });
    const data = await res.json().catch(() => ({}));
    return { reachable: true, ok: res.ok, ...data };
  } catch (e) { return { reachable: false, ok: false, error: e.message }; }
}

module.exports = { predict: (b) => post('/predict', b), priority: (b) => post('/priority', b), health };
