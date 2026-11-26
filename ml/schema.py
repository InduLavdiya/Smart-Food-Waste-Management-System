"""Single source of truth for the model's feature schema (matches the original notebook)."""

CATEGORICAL_FEATURES = [
    "donor_type", "city", "food_category", "perishable",
    "storage_condition", "allergen_info",
]
NUMERIC_FEATURES = [
    "quantity_kg", "time_remaining_hours", "distance_km",
    "receiver_capacity_kg", "suitable_receiver_count",
]
FEATURES = [
    "donor_type", "city", "food_category", "quantity_kg", "time_remaining_hours",
    "perishable", "storage_condition", "distance_km", "receiver_capacity_kg",
    "suitable_receiver_count", "allergen_info",
]
TARGET = "collection_status"
TARGET_MAP = {"Collected": 0, "Uncollected": 1}

# Plausible-input bounds used for API validation (training data ranges are narrower:
# the model simply flat-extrapolates outside them; we warn instead of rejecting).
NUMERIC_BOUNDS = {
    "quantity_kg": (0.1, 100000.0),
    "time_remaining_hours": (0.0, 24 * 30.0),
    "distance_km": (0.0, 5000.0),
    "receiver_capacity_kg": (0.0, 1000000.0),
    "suitable_receiver_count": (0, 10000),
}
