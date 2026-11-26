"""Model loading, input validation and prediction (same Pipeline as training)."""
import json
import os

import joblib
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("MODEL_DIR", os.path.join(HERE, "models"))


class ModelNotAvailable(Exception):
    pass


class ValidationFailed(Exception):
    def __init__(self, errors):
        super().__init__("validation failed")
        self.errors = errors


_state = {"pipeline": None, "meta": None, "error": None}


def load_model(force=False):
    """Load pipeline + metadata once. Never raises; records the error instead."""
    if _state["pipeline"] is not None and not force:
        return True
    try:
        with open(os.path.join(MODEL_DIR, "model_meta.json")) as f:
            meta = json.load(f)
        pipeline = joblib.load(os.path.join(MODEL_DIR, "risk_pipeline.joblib"))
        _state.update(pipeline=pipeline, meta=meta, error=None)
        return True
    except Exception as exc:  # missing file, version mismatch, corrupt pickle ...
        _state.update(pipeline=None, meta=None, error=f"{type(exc).__name__}: {exc}")
        return False


def status():
    load_model()
    return {"model_loaded": _state["pipeline"] is not None, "error": _state["error"],
            "model_name": (_state["meta"] or {}).get("model_name"),
            "threshold": (_state["meta"] or {}).get("threshold")}


def get_meta():
    if not load_model():
        raise ModelNotAvailable(_state["error"])
    return _state["meta"]


def validate(payload):
    """Return (clean_row_dict, warnings). Raises ValidationFailed with a list of errors."""
    meta = get_meta()
    errors, warnings, row = [], [], {}
    if not isinstance(payload, dict):
        raise ValidationFailed([{"field": "_body", "message": "JSON object expected"}])

    for col in meta["categorical_features"]:
        val = payload.get(col)
        if val is None or (isinstance(val, str) and not val.strip()):
            errors.append({"field": col, "message": "required field is missing"})
            continue
        val = str(val).strip()
        allowed = meta["categories"][col]
        if val not in allowed:
            if col == "city":  # open-ended in real use; model simply has no city signal for it
                warnings.append(f"city '{val}' was not in the training data; model has no city-specific signal for it")
            else:
                errors.append({"field": col, "message": f"'{val}' is not a known value", "allowed": allowed})
                continue
        row[col] = val

    for col in meta["numeric_features"]:
        val = payload.get(col)
        if val is None or val == "":
            errors.append({"field": col, "message": "required field is missing"})
            continue
        if isinstance(val, bool):
            errors.append({"field": col, "message": "must be a number"})
            continue
        try:
            num = float(val)
        except (TypeError, ValueError):
            errors.append({"field": col, "message": "must be a number"})
            continue
        if num != num or num in (float("inf"), float("-inf")):
            errors.append({"field": col, "message": "must be a finite number"})
            continue
        if num < 0:
            errors.append({"field": col, "message": "must be >= 0"})
            continue
        if col == "quantity_kg" and num == 0:
            errors.append({"field": col, "message": "must be > 0"})
            continue
        lo, hi = meta["numeric_ranges_in_training"][col]
        if num < lo or num > hi:
            warnings.append(f"{col}={num} is outside the training range [{lo}, {hi}]; prediction is an extrapolation")
        row[col] = num

    if errors:
        raise ValidationFailed(errors)
    return row, warnings


def risk_level_for(prob, meta):
    b = meta["risk_bands"]
    if prob >= b["high_min"]:
        return "High"
    if prob >= b["low_max"]:
        return "Medium"
    return "Low"


def predict(payload):
    meta = get_meta()
    row, warnings = validate(payload)
    frame = pd.DataFrame([row], columns=meta["features"])
    prob = float(_state["pipeline"].predict_proba(frame)[0, 1])
    return {
        "prediction": "Uncollected" if prob >= meta["threshold"] else "Collected",
        "risk_probability": round(prob, 4),
        "risk_level": risk_level_for(prob, meta),
        "threshold": meta["threshold"],
        "model": meta["model_name"],
        "warnings": warnings,
        "disclaimer": "Prototype model trained on synthetic data; not validated on real donations.",
    }
