import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "ml"))
import pytest
import priority_engine as E
import predict as P
from app import app

GOOD = dict(donor_type="Restaurant", city="Hyderabad", food_category="Biryani", quantity_kg=100,
            time_remaining_hours=0.75, perishable="Yes", storage_condition="Room Temperature",
            distance_km=8, receiver_capacity_kg=40, suitable_receiver_count=1, allergen_info="None specified")

@pytest.fixture
def c(): return app.test_client()

def test_health(c):
    r = c.get("/health"); assert r.status_code == 200 and r.json["model_loaded"]

def test_predict_ok(c):
    r = c.post("/predict", json=GOOD); assert r.status_code == 200
    j = r.json; assert j["prediction"] in ("Collected", "Uncollected"); assert 0 <= j["risk_probability"] <= 1
    assert j["risk_level"] in ("Low", "Medium", "High")

def test_predict_missing_field(c):
    b = dict(GOOD); del b["quantity_kg"]
    r = c.post("/predict", json=b); assert r.status_code == 422
    assert r.json["error"]["fields"][0]["field"] == "quantity_kg"

def test_predict_bad_category_and_negative(c):
    b = dict(GOOD, food_category="Pizza", distance_km=-1)
    r = c.post("/predict", json=b); assert r.status_code == 422
    assert {f["field"] for f in r.json["error"]["fields"]} == {"food_category", "distance_km"}

def test_predict_not_json(c):
    assert c.post("/predict", data="x", content_type="text/plain").status_code == 400

def test_predict_unknown_city_warns(c):
    r = c.post("/predict", json=dict(GOOD, city="Nizamabad")); assert r.status_code == 200 and r.json["warnings"]

def test_pipeline_matches_training_schema():
    m = P.get_meta(); assert m["features"] == P.get_meta()["categorical_features"] + m["numeric_features"]

def test_spec_example_is_urgent():
    r = E.evaluate(dict(risk_level="High", risk_probability=0.65, time_remaining_hours=0.75, quantity_kg=100,
        max_receiver_capacity_kg=40, suitable_receiver_count=1, perishable="Yes", storage_condition="Refrigerated"))
    assert r["priority"] == "High" and r["urgent"]
    assert r["recommended_action"].startswith("URGENT")
    assert "splitting" in r["recommended_action"] and "additional" in r["recommended_action"]
    assert r["reasons"]

def test_low_risk_normal():
    r = E.evaluate(dict(risk_level="Low", time_remaining_hours=10, quantity_kg=10, max_receiver_capacity_kg=100,
        suitable_receiver_count=3, nearest_receiver_km=3, perishable="No"))
    assert r["priority"] == "Low" and not r["urgent"] and "Normal" in r["recommended_action"]

def test_no_receiver_action():
    r = E.evaluate(dict(risk_level="Medium", time_remaining_hours=5, quantity_kg=10, suitable_receiver_count=0))
    assert "notify" in r["recommended_action"].lower()

def test_expired_overrides_ml():
    r = E.evaluate(dict(risk_level="High", risk_probability=0.99, time_remaining_hours=-1, quantity_kg=10, is_expired=True))
    assert r["priority"] == "Expired" and "Do not" in r["recommended_action"]

def test_food_safety_overrides_ml():
    r = E.evaluate(dict(risk_level="High", time_remaining_hours=3, quantity_kg=10, perishable="Yes",
        storage_condition="Room Temperature", hours_since_prepared=6, suitable_receiver_count=2, max_receiver_capacity_kg=50))
    assert r["priority"] == "Safety Hold"

def test_config_override():
    r = E.evaluate(dict(risk_level="Medium", time_remaining_hours=5, quantity_kg=10, suitable_receiver_count=2,
        max_receiver_capacity_kg=50, nearest_receiver_km=2, perishable="No"), {"medium_priority_score": 10})
    assert r["priority"] == "Medium"

def test_priority_route(c):
    r = c.post("/priority", json={"prediction_input": GOOD, "engine_input": dict(time_remaining_hours=0.75, quantity_kg=100,
        max_receiver_capacity_kg=40, suitable_receiver_count=1, perishable="Yes", storage_condition="Room Temperature")})
    assert r.status_code == 200 and r.json["priority"]["reasons"]
