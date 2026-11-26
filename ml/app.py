"""Flask ML service: /health, /predict, /priority, /schema."""
import hmac
import os

from flask import Flask, jsonify, request

import predict as P
import priority_engine as E

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024
API_KEY = os.environ.get("ML_API_KEY", "")


def err(status, code, message, **extra):
    return jsonify({"error": {"code": code, "message": message, **extra}}), status


@app.before_request
def check_key():
    # Optional shared secret so only the Node backend can call the service.
    if API_KEY and request.path != "/health":
        if not hmac.compare_digest(request.headers.get("X-API-Key", ""), API_KEY):
            return err(401, "unauthorized", "Missing or invalid X-API-Key")


@app.errorhandler(404)
def nf(_):
    return err(404, "not_found", "Unknown endpoint")


@app.errorhandler(405)
def mna(_):
    return err(405, "method_not_allowed", "Method not allowed")


@app.errorhandler(413)
def too_big(_):
    return err(413, "payload_too_large", "Request body too large")


@app.errorhandler(Exception)
def unexpected(e):
    app.logger.exception("Unhandled error")
    return err(500, "internal_error", "Unexpected server error")


@app.get("/health")
def health():
    s = P.status()
    return jsonify({"status": "ok" if s["model_loaded"] else "degraded", **s}), (200 if s["model_loaded"] else 503)


@app.get("/schema")
def schema():
    try:
        m = P.get_meta()
    except P.ModelNotAvailable as e:
        return err(503, "model_unavailable", "Model could not be loaded", detail=str(e))
    return jsonify({k: m[k] for k in ("features", "categories", "numeric_ranges_in_training", "threshold", "risk_bands", "model_name")})


def _json_body():
    body = request.get_json(silent=True)
    if body is None or not isinstance(body, dict):
        return None
    return body


@app.post("/predict")
def predict_route():
    body = _json_body()
    if body is None:
        return err(400, "invalid_json", "Request body must be a JSON object")
    try:
        return jsonify(P.predict(body))
    except P.ValidationFailed as v:
        return err(422, "validation_error", "Invalid or missing input", fields=v.errors)
    except P.ModelNotAvailable as e:
        return err(503, "model_unavailable", "Prediction model could not be loaded", detail=str(e))


@app.get("/priority/config")
def priority_config():
    return jsonify({"config": E.load_config(),
                    "note": "Prototype decision rules; not scientifically validated universal values."})


@app.post("/priority")
def priority_route():
    """Body: {"engine_input": {...}, "overrides": {...}}  engine_input may omit
    risk_probability/risk_level if a full "prediction_input" is supplied."""
    body = _json_body()
    if body is None:
        return err(400, "invalid_json", "Request body must be a JSON object")
    eng = body.get("engine_input")
    if not isinstance(eng, dict):
        return err(422, "validation_error", "engine_input object is required")
    eng = dict(eng)
    prediction = None
    if body.get("prediction_input") is not None:
        try:
            prediction = P.predict(body["prediction_input"])
        except P.ValidationFailed as v:
            return err(422, "validation_error", "Invalid or missing prediction_input", fields=v.errors)
        except P.ModelNotAvailable as e:
            return err(503, "model_unavailable", "Prediction model could not be loaded", detail=str(e))
        eng["risk_probability"] = prediction["risk_probability"]
        eng["risk_level"] = prediction["risk_level"]
    missing = [k for k in ("time_remaining_hours", "quantity_kg") if eng.get(k) is None]
    if missing:
        return err(422, "validation_error", "Missing fields", fields=[{"field": k, "message": "required"} for k in missing])
    result = E.evaluate(eng, body.get("overrides"))
    return jsonify({"prediction": prediction, "priority": result})


if __name__ == "__main__":
    P.load_model()
    app.run(host=os.environ.get("ML_HOST", "127.0.0.1"), port=int(os.environ.get("ML_PORT", "5001")))
