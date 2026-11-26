# API Documentation

Base URL: `http://localhost:5000/api` (Express). ML service: `http://127.0.0.1:5001`.
All bodies are JSON except donation create/update, which use `multipart/form-data` (field `images`, max 3 files, JPEG/PNG/WebP, ≤ `MAX_IMAGE_MB`).
Authenticated routes need `Authorization: Bearer <JWT>`.

Errors use one shape: `{ "error": { "message": "...", "details": [ { "field": "quantityKg", "message": "..." } ] } }` with status 400 (bad id), 401 (no/invalid token), 403 (role/ownership/verification), 404, 409 (state conflict), 422 (validation), 429 (rate limit), 500 (generic, no internals leaked).

## Public
| Method & path | Description |
|---|---|
| `GET /health` | API status + ML service reachability |
| `GET /meta` | allowed donor types, categories, storage, allergens, org types, known cities |
| `POST /auth/register` | `role` = `donor` or `receiver` (never `admin`). Receivers must send org fields (`orgName`, `orgType`, `capacityKg`, `acceptedCategories`, …). Returns `{ token, user }` |
| `POST /auth/login` | `{ email, password }` → `{ token, user }` (same 401 for wrong password/unknown email; suspended users blocked) |

| `POST /auth/forgot-password` | `{ email }` → always `200 { message, resendAfterSec }` (same reply if the account does not exist). Sends a 6-digit OTP by e-mail (valid `OTP_TTL_MINUTES`; 60 s resend cool-down). Only when SMTP is not configured and `OTP_DEV_MODE=true` the response also contains `devOtp` |
| `POST /auth/reset-password` | `{ email, otp, newPassword }` → 200 on success; 400 wrong/expired OTP; 422 bad format/weak password; 429 too many wrong attempts. OTP is single-use and earlier login tokens are revoked |

## Any logged-in user
| `GET /auth/me` | user (+ organization for receivers) |
| `PUT /auth/me` | update name, phone, location, donor fields |
| `PUT /auth/password` | `{ currentPassword, newPassword }` |
| `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` | in-app notifications |

## Donor
| Method & path | Description |
|---|---|
| `POST /donations` | create (calls ML + priority engine; returns donation with `risk` and `priority`) |
| `GET /donations/mine?status=` | own donations (+ `pendingRequests`) |
| `GET /donations/:id` | own donation details |
| `PUT /donations/:id` | edit while Available/Requested and nothing accepted; re-predicts |
| `POST /donations/:id/cancel` | cancel; open requests are closed and receivers notified |
| `POST /donations/:id/recalculate` | refresh status, risk and priority now |
| `GET /donations/:id/requests` | requests for the donation |
| `GET /requests/incoming?status=` | all pickup requests for the donor's donations |
| `POST /requests/:id/accept` `{note}` | atomic quantity reservation; reveals receiver contact |
| `POST /requests/:id/reject` `{note}` | |
| `POST /requests/:id/complete` | donor or receiver, only from *Picked Up* |

## Receiver
| `GET /organization/me`, `PUT /organization/me` | organization profile (editing a rejected org's identity fields resubmits it) |
| `GET /donations?q=&category=&city=&storage=&risk=&priority=&urgent=true&sort=priority\|deadline\|newest\|quantity\|distance&page=&limit=` | browse open donations (includes `match`: suitability + distance) |
| `GET /donations/nearby` | only donations suitable for this organization, nearest first |
| `GET /donations/:id` | details incl. `match` and `myRequest` |
| `POST /requests` `{donationId, quantityKg, message?, proposedPickupTime?}` | **verified receivers only**; ≤ capacity and ≤ remaining; one open request per donation |
| `GET /requests/mine?status=` | own requests (donor contact visible only after acceptance) |
| `POST /requests/:id/cancel` / `pickup` / `complete` | own request only; `pickup` from Accepted, `complete` from Picked Up |

## Admin (`/admin/*`)
`GET /stats`, `GET /users?role=&status=&q=`, `POST /users/:id/status {status: active|suspended}` (admins cannot be suspended), `GET /organizations?status=`, `POST /organizations/:id/verify`, `POST /organizations/:id/reject {note}` (reason required), `GET /donations`, `GET /high-risk`, `GET /expired`, `GET /requests`, `POST /donations/:id/remove {reason}`, `GET /analytics`, `GET /engine-config` (read-only thresholds).

## Status rules
Donation: `Available → Requested → Accepted → Picked Up → Completed`; also `Rejected`, `Cancelled`, `Expired`. Request: `Pending → Accepted → Picked Up → Completed`; also `Rejected`, `Cancelled`, `Expired`. Overdue donations become `Expired` lazily on reads and every `MAINTENANCE_INTERVAL_SEC`; their open requests expire too.

## ML service (Flask)
### `GET /health`
`200 {"status":"ok","model_loaded":true,"model_name":"Logistic Regression","threshold":0.36}`; `503` if the model cannot be loaded.

### `POST /predict`
Request (all 11 fields required):
```json
{ "donor_type":"Restaurant","city":"Hyderabad","food_category":"Biryani","quantity_kg":100,
  "time_remaining_hours":0.75,"perishable":"Yes","storage_condition":"Refrigerated","distance_km":6,
  "receiver_capacity_kg":40,"suitable_receiver_count":1,"allergen_info":"None specified" }
```
Response (values illustrative):
```json
{ "prediction":"Uncollected","risk_probability":0.3871,"risk_level":"Medium","threshold":0.36,
  "model":"Logistic Regression","warnings":[],"disclaimer":"Prototype model trained on synthetic data; not validated on real donations." }
```
`prediction` = `Uncollected` when probability ≥ threshold. `risk_level` bands (Low ≤ 33rd percentile, High ≥ 75th percentile of out-of-fold training scores; a prototype convention, not validated) are saved in `model_meta.json`.
Errors: `422 {"error":{"code":"validation_error","message":"...","fields":[{"field":"quantity_kg","message":"..."}]}}`; `503 model_unavailable`; `400` not JSON.

### `POST /priority`
`{ "engine_input": { risk_probability, risk_level, time_remaining_hours, quantity_kg, perishable, storage_condition, food_category, suitable_receiver_count, max_receiver_capacity_kg, nearest_receiver_km, hours_since_prepared?, status?, is_expired? }, "prediction_input": {…optional, to also predict…}, "overrides": {…thresholds…} }`
→ `{ prediction, priority: { priority, urgent, score, risk_level, recommended_action, actions[], reasons[], safety_block, config_used, disclaimer } }`

### `GET /priority/config` – default thresholds. `GET /schema` – feature schema.
If `ML_API_KEY` is set, all routes except `/health` require header `X-API-Key`.
