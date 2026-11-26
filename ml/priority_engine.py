"""
Dynamic Donation Priority and Action Recommendation Engine.

A transparent, rule-based layer that sits ON TOP of the ML risk estimate.
All numbers in DEFAULT_CONFIG are PROTOTYPE decision rules chosen by the
project team for demonstration. They are NOT scientifically validated
universal values and can be overridden per call or via PRIORITY_CONFIG_JSON.

Safety guarantee: expiry and food-safety checks run FIRST and cannot be
overridden by the ML prediction. An expired or unsafe donation never receives a
"pickup" recommendation, regardless of predicted risk.
"""
import copy
import json
import os

DEFAULT_CONFIG = {
    # --- score contributions (points) ---
    "risk_points": {"High": 40, "Medium": 20, "Low": 0},
    "time_points": [          # (max_hours_remaining, points) first match wins
        {"max_hours": 1.0, "points": 35},
        {"max_hours": 3.0, "points": 20},
        {"max_hours": 6.0, "points": 8},
    ],
    "no_suitable_receiver_points": 15,
    "capacity_shortfall_points": 10,
    "far_receiver_points": 5,
    "large_quantity_points": 5,
    "perishable_room_temp_points": 5,
    # --- thresholds ---
    "far_receiver_km": 15.0,
    "large_quantity_kg": 50.0,
    "high_priority_score": 55,
    "medium_priority_score": 30,
    "urgent_hours": 1.5,          # High risk AND <= this many hours -> urgent
    "urgent_score": 75,           # or any score >= this
    "critical_window_hours": 1.0, # short window + (no receiver or capacity short) -> urgent
    # --- safety rules (cannot be overridden by ML) ---
    "min_pickup_window_hours": 0.25,        # < 15 min left: collection not realistic
    "max_hours_since_prepared_room_temp_perishable": 4.0,
    "max_hours_since_prepared_refrigerated_perishable": 24.0,
}


def load_config(overrides=None):
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    env = os.environ.get("PRIORITY_CONFIG_JSON")
    for src in (json.loads(env) if env else None, overrides):
        if isinstance(src, dict):
            for k, v in src.items():
                if k in cfg:
                    cfg[k] = v
    return cfg


def _num(d, key, default=None):
    v = d.get(key, default)
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return default


def evaluate(inp, overrides=None):
    """
    inp keys:
      risk_probability (0-1), risk_level (Low|Medium|High),
      time_remaining_hours, quantity_kg, perishable (bool|'Yes'/'No'),
      storage_condition, food_category,
      suitable_receiver_count, max_receiver_capacity_kg, total_receiver_capacity_kg,
      nearest_receiver_km, is_expired (bool), hours_since_prepared (optional),
      status (optional donation status)
    returns dict: priority, urgent, score, risk_level, recommended_action,
                  actions[], reasons[], safety_block, config_used, disclaimer
    """
    cfg = load_config(overrides)
    reasons, actions = [], []
    score = 0

    hours = _num(inp, "time_remaining_hours", 0.0)
    qty = _num(inp, "quantity_kg", 0.0)
    risk_level = inp.get("risk_level") or "Medium"
    risk_p = _num(inp, "risk_probability")
    n_suit = int(_num(inp, "suitable_receiver_count", 0) or 0)
    max_cap = _num(inp, "max_receiver_capacity_kg", 0.0) or 0.0
    total_cap = _num(inp, "total_receiver_capacity_kg", max_cap) or 0.0
    nearest = _num(inp, "nearest_receiver_km")
    perishable = str(inp.get("perishable", "")).lower() in ("yes", "true", "1")
    storage = inp.get("storage_condition", "")
    since_prep = _num(inp, "hours_since_prepared")
    status = inp.get("status")

    base = {"config_used": cfg,
            "disclaimer": "Prototype decision rules; thresholds are configurable and not scientifically validated."}

    # ---------- SAFETY / EXPIRY GATES (run first, ML cannot override) ----------
    if inp.get("is_expired") or hours <= 0:
        return {**base, "priority": "Expired", "urgent": False, "score": 0, "risk_level": risk_level,
                "safety_block": "expired",
                "recommended_action": "Do not arrange pickup — the pickup deadline has passed. Mark the donation as expired.",
                "actions": ["Do not recommend pickup", "Mark donation as expired / close listing"],
                "reasons": ["Pickup deadline has passed. Expiry rules override any ML prediction."]}
    if status in ("Cancelled", "Rejected", "Completed", "Expired"):
        return {**base, "priority": "Closed", "urgent": False, "score": 0, "risk_level": risk_level,
                "safety_block": None,
                "recommended_action": f"No action needed — donation is {status}.",
                "actions": [], "reasons": [f"Donation status is {status}."]}
    if since_prep is not None and perishable:
        limit = (cfg["max_hours_since_prepared_room_temp_perishable"] if storage == "Room Temperature"
                 else cfg["max_hours_since_prepared_refrigerated_perishable"] if storage == "Refrigerated" else None)
        if limit is not None and since_prep > limit:
            return {**base, "priority": "Safety Hold", "urgent": False, "score": 0, "risk_level": risk_level,
                    "safety_block": "food_safety",
                    "recommended_action": "Do not arrange pickup — perishable food has exceeded the configured safe holding time. Donor should discard or have it inspected.",
                    "actions": ["Do not recommend pickup", "Ask donor to verify food safety"],
                    "reasons": [f"Perishable food held {since_prep:.1f} h at {storage} exceeds the configured limit of {limit:.0f} h. Food-safety rules override ML."]}
    if hours < cfg["min_pickup_window_hours"]:
        return {**base, "priority": "Closed", "urgent": False, "score": 0, "risk_level": risk_level,
                "safety_block": "window_too_short",
                "recommended_action": "Pickup window is too short for a realistic collection. Do not dispatch; let the listing expire.",
                "actions": ["Do not recommend pickup"],
                "reasons": [f"Only {hours*60:.0f} minutes remain (< {cfg['min_pickup_window_hours']*60:.0f} min minimum window)."]}

    # ---------- SCORING ----------
    pts = cfg["risk_points"].get(risk_level, 0)
    score += pts
    ptxt = f" ({risk_p:.0%})" if risk_p is not None else ""
    reasons.append(f"ML collection risk is {risk_level}{ptxt} → +{pts} points")

    tpts = 0
    for band in cfg["time_points"]:
        if hours <= band["max_hours"]:
            tpts = band["points"]
            break
    score += tpts
    tlabel = f"{hours*60:.0f} minutes" if hours < 1.5 else f"{hours:.1f} hours"
    reasons.append(f"{tlabel} remaining until pickup deadline → +{tpts} points")

    capacity_short = n_suit > 0 and max_cap < qty
    if n_suit == 0:
        score += cfg["no_suitable_receiver_points"]
        reasons.append(f"No suitable verified receiver is currently available → +{cfg['no_suitable_receiver_points']} points")
    else:
        reasons.append(f"{n_suit} suitable receiver(s) available (largest capacity {max_cap:.0f} kg)")
    if capacity_short:
        score += cfg["capacity_shortfall_points"]
        reasons.append(f"Largest receiver capacity ({max_cap:.0f} kg) is below donation quantity ({qty:.0f} kg) → +{cfg['capacity_shortfall_points']} points")
    if nearest is not None and n_suit > 0 and nearest > cfg["far_receiver_km"]:
        score += cfg["far_receiver_points"]
        reasons.append(f"Nearest suitable receiver is {nearest:.1f} km away (> {cfg['far_receiver_km']:.0f} km) → +{cfg['far_receiver_points']} points")
    if qty >= cfg["large_quantity_kg"]:
        score += cfg["large_quantity_points"]
        reasons.append(f"Large quantity ({qty:.0f} kg ≥ {cfg['large_quantity_kg']:.0f} kg) → +{cfg['large_quantity_points']} points")
    if perishable and storage == "Room Temperature":
        score += cfg["perishable_room_temp_points"]
        reasons.append(f"Perishable food at room temperature → +{cfg['perishable_room_temp_points']} points")

    priority = ("High" if score >= cfg["high_priority_score"]
                else "Medium" if score >= cfg["medium_priority_score"] else "Low")

    urgent = bool(
        (risk_level == "High" and hours <= cfg["urgent_hours"])
        or (hours <= cfg["critical_window_hours"] and (n_suit == 0 or capacity_short))
        or score >= cfg["urgent_score"])
    if urgent:
        priority = "High"
        reasons.append("Marked URGENT: short pickup window combined with high risk and/or receiver shortfall.")

    # ---------- ACTIONS ----------
    if n_suit == 0:
        actions.append("Find and notify additional eligible (verified) receivers; consider widening the search radius or relaxing category filters.")
    if capacity_short:
        actions.append(f"Consider splitting the donation among multiple receivers — the largest available receiver can take {max_cap:.0f} kg of {qty:.0f} kg."
                       + (" Notify additional eligible receivers." if n_suit < 2 else ""))
    if n_suit >= 1 and not capacity_short and risk_level == "High":
        actions.append("Send a reminder to suitable receivers and confirm a collection time.")
    if n_suit >= 1 and hours <= cfg["urgent_hours"]:
        actions.append("Contact the nearest suitable receiver directly and confirm pickup immediately.")
    if hours <= 3 and perishable:
        actions.append("Ask the donor to keep the food under correct storage conditions until collected.")
    if not actions:
        actions.append("Normal priority — keep the donation listed; no special action needed.")

    primary = actions[0] if len(actions) == 1 else " ".join(actions[:2])
    if urgent:
        primary = "URGENT — " + primary

    return {**base, "priority": priority, "urgent": urgent, "score": score, "risk_level": risk_level,
            "safety_block": None, "recommended_action": primary, "actions": actions, "reasons": reasons}
