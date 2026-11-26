# Architecture

## Components
```
┌────────────┐  HTTPS/JSON   ┌───────────────────────┐   Mongoose   ┌───────────┐
│  Browser   │──────────────►│ Express API (Node)    │─────────────►│  MongoDB  │
│ static SPA │◄──────────────│  routes → controllers │              └───────────┘
│ HTML/CSS/JS│   (also serves│  → services           │  HTTP/JSON   ┌───────────────────────┐
└────────────┘  frontend and │  auth, RBAC, upload   │─────────────►│ Flask ML service      │
                 /uploads)   └───────────────────────┘              │ /predict /priority    │
                                                                    │ sklearn Pipeline +    │
                                                                    │ priority_engine.py    │
                                                                    └───────────────────────┘
```
Each part is independently runnable: the frontend is plain static files; the backend only knows the ML service through `services/mlClient.js` (URL, timeout and optional key from `.env`); the ML service has no database access.

## Backend layers
- `routes/index.js` – URL → middleware (`authenticate`, `requireRole`, rate limit, upload) → controller.
- `controllers/` – request validation (`utils/validate.js`), authorization checks (ownership), response shaping (`dto.js`).
- `services/` – `priorityService` (builds engine inputs from the donation + matching receivers, calls ML, stores a risk/priority snapshot on the donation), `matching` (category/storage/capacity/availability/distance suitability), `lifecycle` (expiry + status recomputation), `mlClient` (with a labelled fallback heuristic), `priorityFallback`, `notify`.
- `models/` – User, ReceiverOrganization, Donation, PickupRequest, Notification (timestamps, enums, validation, indexes; unique `openKey` prevents duplicate open requests per donation+receiver).

## Data flow: creating a donation
1. Donor submits the form → `POST /donations` (validated, images sniffed by magic bytes).
2. `priorityService.refreshDonation` finds verified, available, suitable receivers (category, storage, capacity, radius), derives *suitable count*, *largest capacity*, *nearest distance* (coordinates or city-centre estimate).
3. Calls the ML service `/priority` with prediction + engine input. The ML service predicts risk (pipeline + saved threshold) and the engine produces priority/action/reasons.
4. The snapshot is stored in `donation.risk` / `donation.priority` and shown in the UI.
5. Recalculation repeats steps 2–4 on change events (see README §4) and periodically.

## Safety ordering inside the engine
1. expired / no time → `Expired`, no pickup recommendation
2. closed status → `Closed`
3. food-safety hold (perishable room-temp > 4 h since prepared; refrigerated > 24 h) → `Safety Hold`
4. only then ML risk + time + quantity + capacity + receivers + distance → score → Low/Medium/High, urgent flag, actions and reasons.

## Concurrency
`accept` reserves quantity with one conditional `findOneAndUpdate` (`remaining ≥ requested`, still open, not expired), flips the request with a conditional update, serialises per donation in-process, and verifies the invariant *sum(accepted) ≤ quantity*, rolling back on violation. Tests: two competing accepts and eight parallel accepts of the same request.

## Security
bcrypt (cost 12), JWT (secret from env, startup refuses weak secret), role middleware, ownership checks, helmet + strict CSP (no inline scripts), CORS allow-list, rate-limited auth, 100 kb JSON limit, regex-escaped search, random server-generated upload names, MIME + magic-byte checks, generic 500 messages, no secrets in frontend.

## ML pipeline
`ColumnTransformer(OneHotEncoder(handle_unknown="ignore") on 6 categorical, StandardScaler on the 5 numeric features for Logistic Regression)` + classifier inside one `sklearn.Pipeline`, saved with joblib; the threshold in `risk_threshold.json`; schema/categories in `model_meta.json`. The Flask API validates inputs against that schema and calls `pipeline.predict_proba` on a DataFrame with the same column names, so training and serving preprocessing are identical.
