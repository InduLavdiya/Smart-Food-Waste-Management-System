/**
 * Offline fallback used ONLY when the Python ML service is unreachable.
 *  - risk is a simple heuristic (NOT the ML model) and is labelled source:'fallback-heuristic'
 *  - priority rules are a JS port of ml/priority_engine.py with the same default thresholds
 * Safety rules (expiry, holding time) behave identically and still override everything.
 */
const CFG = {
  riskPoints: { High: 40, Medium: 20, Low: 0, Unknown: 10 },
  timePoints: [{ max: 1, pts: 35 }, { max: 3, pts: 20 }, { max: 6, pts: 8 }],
  noReceiver: 15, capShort: 10, far: 5, large: 5, perishRoom: 5,
  farKm: 15, largeKg: 50, high: 55, medium: 30, urgentHours: 1.5, urgentScore: 75, criticalWindow: 1,
  minWindow: 0.25, maxRoomHrs: 4, maxFridgeHrs: 24,
};

function heuristicRisk(i) {
  let p = 0.25;
  if (i.time_remaining_hours < 2) p += 0.25; else if (i.time_remaining_hours < 4) p += 0.1;
  if (!i.suitable_receiver_count) p += 0.2;
  if (i.max_receiver_capacity_kg < i.quantity_kg) p += 0.1;
  if (i.nearest_receiver_km > CFG.farKm) p += 0.1;
  p = Math.min(0.95, p);
  return { probability: +p.toFixed(3), level: p >= 0.6 ? 'High' : p >= 0.4 ? 'Medium' : 'Low' };
}

function evaluate(i) {
  const base = { disclaimer: 'Fallback rules (ML service unavailable). Prototype thresholds, not validated.' };
  const hours = i.time_remaining_hours, qty = i.quantity_kg, n = i.suitable_receiver_count || 0;
  const maxCap = i.max_receiver_capacity_kg || 0;
  if (i.is_expired || hours <= 0) return { ...base, priority: 'Expired', urgent: false, score: 0, risk_level: i.risk_level, safety_block: 'expired',
    recommended_action: 'Do not arrange pickup — the pickup deadline has passed. Mark the donation as expired.',
    actions: ['Do not recommend pickup', 'Mark donation as expired / close listing'], reasons: ['Pickup deadline has passed. Expiry rules override any ML prediction.'] };
  if (['Cancelled', 'Rejected', 'Completed', 'Expired'].includes(i.status)) return { ...base, priority: 'Closed', urgent: false, score: 0, risk_level: i.risk_level, safety_block: null,
    recommended_action: `No action needed — donation is ${i.status}.`, actions: [], reasons: [`Donation status is ${i.status}.`] };
  const per = i.perishable === 'Yes';
  if (per && i.hours_since_prepared != null) {
    const lim = i.storage_condition === 'Room Temperature' ? CFG.maxRoomHrs : i.storage_condition === 'Refrigerated' ? CFG.maxFridgeHrs : null;
    if (lim && i.hours_since_prepared > lim) return { ...base, priority: 'Safety Hold', urgent: false, score: 0, risk_level: i.risk_level, safety_block: 'food_safety',
      recommended_action: 'Do not arrange pickup — perishable food has exceeded the configured safe holding time. Donor should discard or have it inspected.',
      actions: ['Do not recommend pickup', 'Ask donor to verify food safety'], reasons: [`Perishable food held ${i.hours_since_prepared.toFixed(1)} h exceeds the ${lim} h limit. Food-safety rules override ML.`] };
  }
  if (hours < CFG.minWindow) return { ...base, priority: 'Closed', urgent: false, score: 0, risk_level: i.risk_level, safety_block: 'window_too_short',
    recommended_action: 'Pickup window is too short for a realistic collection. Do not dispatch; let the listing expire.', actions: ['Do not recommend pickup'],
    reasons: [`Only ${Math.round(hours * 60)} minutes remain.`] };

  const reasons = []; let score = CFG.riskPoints[i.risk_level] ?? 0;
  reasons.push(`Collection risk is ${i.risk_level} (heuristic fallback) → +${score} points`);
  const t = CFG.timePoints.find((b) => hours <= b.max); const tp = t ? t.pts : 0; score += tp;
  reasons.push(`${hours < 1.5 ? Math.round(hours * 60) + ' minutes' : hours.toFixed(1) + ' hours'} remaining → +${tp} points`);
  const capShort = n > 0 && maxCap < qty;
  if (n === 0) { score += CFG.noReceiver; reasons.push(`No suitable verified receiver available → +${CFG.noReceiver} points`); }
  else reasons.push(`${n} suitable receiver(s) available (largest capacity ${Math.round(maxCap)} kg)`);
  if (capShort) { score += CFG.capShort; reasons.push(`Largest receiver capacity (${Math.round(maxCap)} kg) is below donation quantity (${Math.round(qty)} kg) → +${CFG.capShort} points`); }
  if (n > 0 && i.nearest_receiver_km > CFG.farKm) { score += CFG.far; reasons.push(`Nearest suitable receiver is far away → +${CFG.far} points`); }
  if (qty >= CFG.largeKg) { score += CFG.large; reasons.push(`Large quantity → +${CFG.large} points`); }
  if (per && i.storage_condition === 'Room Temperature') { score += CFG.perishRoom; reasons.push(`Perishable at room temperature → +${CFG.perishRoom} points`); }
  let priority = score >= CFG.high ? 'High' : score >= CFG.medium ? 'Medium' : 'Low';
  const urgent = (i.risk_level === 'High' && hours <= CFG.urgentHours) || (hours <= CFG.criticalWindow && (n === 0 || capShort)) || score >= CFG.urgentScore;
  if (urgent) { priority = 'High'; reasons.push('Marked URGENT: short pickup window combined with high risk and/or receiver shortfall.'); }
  const actions = [];
  if (n === 0) actions.push('Find and notify additional eligible (verified) receivers; consider widening the search radius or relaxing category filters.');
  if (capShort) actions.push(`Consider splitting the donation among multiple receivers — the largest available receiver can take ${Math.round(maxCap)} kg of ${Math.round(qty)} kg.` + (n < 2 ? ' Notify additional eligible receivers.' : ''));
  if (n >= 1 && !capShort && i.risk_level === 'High') actions.push('Send a reminder to suitable receivers and confirm a collection time.');
  if (n >= 1 && hours <= CFG.urgentHours) actions.push('Contact the nearest suitable receiver directly and confirm pickup immediately.');
  if (hours <= 3 && per) actions.push('Ask the donor to keep the food under correct storage conditions until collected.');
  if (!actions.length) actions.push('Normal priority — keep the donation listed; no special action needed.');
  let primary = actions.length === 1 ? actions[0] : actions.slice(0, 2).join(' ');
  if (urgent) primary = 'URGENT — ' + primary;
  return { ...base, priority, urgent, score, risk_level: i.risk_level, safety_block: null, recommended_action: primary, actions, reasons };
}

module.exports = { heuristicRisk, evaluate };
