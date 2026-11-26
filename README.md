# Smart Food Waste Management System

A B.Tech capstone **prototype**: a web platform where food donors (restaurants, hotels, hostels, caterers, supermarkets, households) list surplus edible food and **verified** receivers (NGOs, food banks, shelters, community organizations) discover it and request collection. A machine-learning model estimates the risk that a donation goes uncollected, and a transparent rule engine turns that estimate into a **priority** and an **explained, recommended next action**.

> **Academic honesty note.** The ML model is trained on a **synthetic** 1,000-row prototype dataset. Its results are *prototype results only* and are **not** real-world validation (see [ML results](#ml-results-honest-summary)). The priority thresholds are configurable demo rules, not scientifically validated values. All demo accounts and demo donations created by the seed script are **fictional and flagged `isDemo`**. There are no real NGO partnerships, donations or statistics anywhere in this project.

---

## 1. Introduction

Smart Food Waste connects surplus-food donors with verified receivers and uses ML plus explainable rules to flag donations that need attention before their pickup deadline.

## 2. Problem statement

Edible surplus food is discarded because donors and receivers are not matched quickly enough: the food is perishable, the pickup window is short, no nearby receiver may accept that category/storage/quantity, or receivers lack capacity. Donors rarely know *which* listings are in danger of expiring uncollected, or *what to do about it*.

## 3. Objectives

- Provide donor, receiver/NGO and admin workflows with a complete donation life-cycle.
- Allow only verified receivers to request food; prevent over-allocation under concurrent requests.
- Estimate uncollected-risk with a leak-free ML pipeline served by a separate Flask service.
- Provide a dynamic, explainable priority and action recommendation for every donation.
- Work locally with no paid third-party service.

## 4. Proposed contribution: Dynamic Donation Priority and Action Recommendation

`ml/priority_engine.py` combines: ML-predicted risk, remaining pickup time, quantity, receiver capacity, distance to suitable receivers, number of suitable receivers, food category/suitability, storage and perishability. It outputs **risk level, priority (Low/Medium/High), an urgent flag, a recommended action and the list of reasons**.

Example (this exact case is a unit test): 100 kg, 45 min left, High risk, largest suitable receiver 40 kg, 1 suitable receiver →

> **URGENT — Consider splitting the donation among multiple receivers — the largest available receiver can take 40 kg of 100 kg. Notify additional eligible receivers. Contact the nearest suitable receiver directly and confirm pickup immediately.**
> Reasons: ML risk High (65%) → +40; 45 min remaining → +35; capacity below quantity → +10; large quantity → +5; marked URGENT because …

Properties:
- **Explainable** – each score contribution is listed as a reason; the UI shows them under "Why this recommendation?".
- **Configurable** – all thresholds live in `DEFAULT_CONFIG` (override with `PRIORITY_CONFIG_JSON` in `.env`).
- **Dynamic** – recalculated on create/edit, on every request/accept/reject/cancel/pickup/complete, when a receiver is verified or changes capacity/availability, on manual "Recalculate", and by a background job every few minutes as time passes.
- **Safety first** – expiry and food-safety holds (e.g. perishable room-temperature food prepared more than 4 h ago) are evaluated *before* ML and can never be overridden by it. An expired donation never gets a pickup recommendation.
- **Not claimed validated** – this is a prototype decision aid; it has not been tested in any real-world setting.

## 5. Features

| Role | Highlights |
|---|---|
| Public | Home, About, How it works, Login, Registration |
| Donor | Register/login, profile, create/edit donation (photos, allergens, storage, perishability, deadline, location), my donations with search/filter, donation details with risk + recommended action, view/accept/reject pickup requests, confirm completion, cancel donation, recalculate priority |
| Receiver / NGO | Register with organization details, verification status banner, browse/search/filter donations, **nearby & suitable** donations, risk/urgency badges, request pickup (only when verified), track requests, mark picked up / completed, collection history, profile (capacity, accepted categories, storage, pause intake) |
| Admin | Dashboard stats, manage users (suspend/reactivate), verify/reject NGOs (rejection needs a reason), all donations, high-risk and expired lists, pickup requests, remove invalid listings with a reason, analytics (Chart.js) + CSV download, read-only view of engine thresholds |
| Account recovery | **Forgot password**: link on the Login page → enter e-mail → receive a 6-digit OTP by e-mail (valid 10 min, 5 attempts, 60 s resend cool-down, single use) → set a new password; old login tokens are revoked |
| System | JWT auth, bcrypt, RBAC, validation, rate-limited auth, safe image upload, in-app notifications, lazy + periodic expiry, concurrency-safe accept |

## 6. Technology stack

- **Frontend:** HTML5, CSS3, vanilla JavaScript (no build step), custom lavender/white responsive design, Chart.js (vendored in `frontend/js/vendor-chart.umd.js`, so no CDN is needed).
- **Backend:** Node.js 18+ (developed on 22), Express 5, REST, Mongoose 9, bcryptjs, jsonwebtoken, multer, helmet, express-rate-limit, cors.
- **Database:** MongoDB.
- **ML:** Python 3.10+, pandas, NumPy, scikit-learn, joblib, Flask.

## 7. Architecture

```
Browser (static HTML/CSS/JS)  ──►  Express API :5000  ──►  MongoDB
                                      │  (also serves /frontend and /uploads)
                                      └──► Flask ML service :5001  (/predict, /priority, /health)
```
Details and diagrams: [docs/architecture.md](docs/architecture.md). If the ML service is down, donations can still be created: the backend uses a clearly **labelled** fallback heuristic for risk (`source: fallback-heuristic`), and the expiry/safety rules still apply.

## 8. Folder structure

```
smart-food-waste/
├── frontend/            HTML pages (public, donor/, receiver/, admin/), css/, js/, assets/
├── backend/             Express app: config/ models/ controllers/ routes/ middleware/ services/ utils/ uploads/
├── ml/                  Flask service + training: app.py train_model.py predict.py priority_engine.py schema.py
│   ├── data/            synthetic dataset (copy of the file you supplied)
│   └── models/          risk_pipeline.joblib, risk_threshold.json, model_meta.json, training_report.json,
│                        original_prototype/ (your original .pkl files, kept untouched for reference)
├── notebooks/           your ORIGINAL notebook, preserved unchanged
├── database/seed.js     admin + optional demo data
├── tests/               backend/ (API integration), ml/ (pytest), e2e/ (Playwright UI), results/ (saved outputs)
├── docs/                project_documentation.md, architecture.md, api_documentation.md
├── .env.example  .gitignore  README.md
```

## 9. Installation requirements

- Node.js 18 or newer (https://nodejs.org) – check with `node -v`
- Python 3.10 or newer – check with `python --version`
- MongoDB Community Server 6/7/8 running locally **or** a free MongoDB Atlas cluster
- A browser (Chrome/Edge/Firefox)

## 10. MongoDB setup

**Option A – local (Windows).** Install *MongoDB Community Server* with "Install MongoDB as a Service". It then listens on `mongodb://127.0.0.1:27017`. Verify in PowerShell: `Get-Service MongoDB` (Status should be *Running*).

**Option B – MongoDB Atlas.** Create a free cluster, add a database user, allow your IP, copy the `mongodb+srv://…` string and put it in `MONGODB_URI` (add a database name, e.g. `/smart_food_waste`).

Collections are created automatically on first use (`users`, `receiverorganizations`, `donations`, `pickuprequests`, `notifications`).

## 11. Environment configuration

From the project root (PowerShell):

```powershell
Copy-Item .env.example .env
# generate a JWT secret and paste it after JWT_SECRET=
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
notepad .env
```
Minimum edits in `.env`: `JWT_SECRET` (≥ 32 chars, **required** – the server refuses to start without it), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (or leave it empty and a random one is printed once by the seed script). Set `DEMO_PASSWORD` or leave it empty for a random one. **Never commit `.env`** (it is git-ignored). Secrets are only read by the backend; nothing secret is in frontend code.

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | token signing key (required) and lifetime |
| `PORT` | API port (default 5000) |
| `CORS_ORIGINS` | allowed browser origins if the frontend is served from another port |
| `ML_SERVICE_URL`, `ML_PORT`, `ML_API_KEY`, `ML_TIMEOUT_MS` | location of the Flask service; optional shared key |
| `ADMIN_NAME/EMAIL/PASSWORD` | initial admin for the seed script |
| `DEMO_PASSWORD` | password for local demo accounts |
| `MATCH_RADIUS_KM`, `RISK_REFRESH_MINUTES`, `MAINTENANCE_INTERVAL_SEC`, `MAX_IMAGE_MB` | optional tuning |
| `PRIORITY_CONFIG_JSON` | optional override of priority-engine thresholds |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | e-mail for the forgot-password OTP (see below). Empty `SMTP_HOST` = OTP printed in the backend console only |
| `OTP_TTL_MINUTES`, `OTP_RESEND_SECONDS`, `OTP_MAX_ATTEMPTS` | OTP validity (10), resend cool-down (60), allowed wrong attempts (5) |
| `OTP_DEV_MODE` | `true` = while SMTP is not configured, also show the OTP on the page (local demo only; ignored when SMTP is configured or `NODE_ENV=production`) |

## 12–14. Running the project (three terminals, Windows PowerShell)

**Terminal 1 – Python ML service**
```powershell
cd smart-food-waste\ml
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # if blocked: Set-ExecutionPolicy -Scope Process Bypass
pip install -r requirements.txt
python train_model.py                  # OPTIONAL: retrains and overwrites ml\models\* (a trained model is already included)
python app.py                          # http://127.0.0.1:5001   (health: /health)
```
> The included `risk_pipeline.joblib` was produced with scikit-learn 1.9.1. If you get a version warning/error on load, just run `python train_model.py` once to rebuild the model with your installed version.

**Terminal 2 – Node.js backend (also serves the frontend)**
```powershell
cd smart-food-waste\backend
npm install
npm run seed            # creates the admin account only
npm run seed:demo       # OPTIONAL: also fictional demo donors/receivers/donations
npm start               # http://localhost:5000
```

**Frontend.** The Express server already serves `frontend/`, so simply open **http://localhost:5000** – no separate frontend step. (If you prefer another static server, e.g. VS Code Live Server on port 5500, it works too: the frontend then calls the API on `http://localhost:5000`, which is already in the default `CORS_ORIGINS`.)

## Forgot password (OTP by e-mail)

On **Login → "Forgot password?"** the user enters their e-mail, receives a 6-digit OTP, and sets a new password. Security: the same generic reply is returned whether or not the e-mail exists; only a keyed hash of the OTP is stored; OTP expires in 10 minutes, is single-use, locks after 5 wrong attempts, and a new OTP replaces the old one (60 s cool-down); suspended accounts get no OTP; after a reset all earlier login tokens are rejected; endpoints are rate-limited.

**To receive the OTP in a real inbox you must configure an SMTP account** (the app cannot e-mail anyone without one). Easiest free option, Gmail:
1. Turn on 2-Step Verification for the Google account, then create an **App password** (Google Account → Security → App passwords).
2. In `.env` set:
```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=yourname@gmail.com
SMTP_PASS=<the 16-character app password>
MAIL_FROM=Smart Food Waste <yourname@gmail.com>
OTP_DEV_MODE=false
```
3. Restart the backend (`npm start`). Register a test user with an e-mail address you can open, then use "Forgot password?".

**Without SMTP (local demo):** the OTP is printed in the backend terminal and, because `OTP_DEV_MODE=true`, also shown in a yellow box on the page (the seeded demo accounts use fake `@example.local` addresses that cannot receive mail). Turn `OTP_DEV_MODE` off for any real use.

## 15. Creating an admin account

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`, then run `npm run seed` in `backend/`. If `ADMIN_PASSWORD` is empty a random password is generated and printed **once**. The script never overwrites an existing admin. There is no public admin registration (the register API rejects `role: admin`). No password is hard-coded anywhere.

## 16. Testing each role manually

Demo accounts exist **only after `npm run seed:demo`** and are local/fictional (password = your `DEMO_PASSWORD`, default `Demo@12345` in the sample `.env` used during development):

| Account | Role | Notes |
|---|---|---|
| `demo.donor1@example.local`, `demo.donor2@example.local` | donor | fictional businesses with sample donations |
| `demo.receiver1@example.local` | receiver | verified, 40 kg capacity, accepts Biryani etc. |
| `demo.receiver2@example.local` | receiver | verified food bank, 150 kg, does **not** accept "Biryani" |
| `demo.receiver3@example.local` | receiver | **pending** verification – cannot request |
| `ADMIN_EMAIL` | admin | created by `npm run seed` |

Suggested walk-through:
1. **Donor** → *Create Donation* (e.g. Biryani, 100 kg, deadline in 1 h, Refrigerated). Open the donation: see risk %, priority, recommended action and "Why this recommendation?".
2. **Receiver 3 (pending)** → open that donation: the request form is disabled with an explanation.
3. **Admin** → *NGO Verification* → verify "Demo Night Shelter".
4. **Receiver 1** → *Available / Nearby Donations* → request e.g. 30 kg.
5. **Donor** → *Pickup Requests* → Accept (contact details appear for both sides). Note the donation priority update.
6. **Receiver 1** → *My Requests* → Mark picked up → Mark completed → see it in *Collection History*.
7. **Admin** → Dashboard, High-Risk, Expired, Analytics (CSV download), remove a listing with a reason.
8. Stop the ML service and create another donation: it still works with a labelled fallback risk.
9. Expiry: create a donation with a deadline a few minutes ahead and wait; it flips to *Expired* (checked every minute and on every read).

## 17. Testing ML predictions

```powershell
# health
curl.exe http://127.0.0.1:5001/health
# prediction  (PowerShell-safe: write the body to a file)
@'
{"donor_type":"Restaurant","city":"Hyderabad","food_category":"Biryani","quantity_kg":100,"time_remaining_hours":0.75,
 "perishable":"Yes","storage_condition":"Refrigerated","distance_km":6,"receiver_capacity_kg":40,
 "suitable_receiver_count":1,"allergen_info":"None specified"}
'@ | Out-File -Encoding ascii body.json
curl.exe -X POST http://127.0.0.1:5001/predict -H "Content-Type: application/json" --data-binary "@body.json"
```
Returns `prediction`, `risk_probability`, `risk_level`, plus `threshold`, `warnings`, and a prototype disclaimer. Missing/invalid fields return HTTP 422 with a per-field `error.fields` list; a model that cannot load returns HTTP 503 with a clear JSON error.

### Automated tests
```powershell
cd smart-food-waste\ml;      python -m pytest ..\tests\ml -v                      # ML + priority engine (no DB needed)
cd ..\backend;               npm test                                            # API integration + forgot-password OTP tests: needs MongoDB + ML service running
# optional browser test (needs Playwright):  npm i -g playwright ; npx playwright install chromium
cd ..;                       node tests\e2e\ui_smoke.js http://localhost:5000
```
The backend test uses `TEST_MONGODB_URI` (default `mongodb://127.0.0.1:27017/sfw_integration_test`) and **drops that database** – never point it at real data. Saved outputs of the runs made while building this project are in `tests/results/` (see [Testing status](#testing-status)).

## ML results (honest summary)

- Data: 1,000 **synthetic** rows, 24.6 % "Uncollected". Stratified 80/20 split (800/200), seed 42.
- **Corrections vs. your original notebook** (original preserved in `notebooks/` and `ml/models/original_prototype/`):
  1. the one-hot encoder was fitted on all 1,000 rows *before* the split → now preprocessing is inside a scikit-learn `Pipeline` fitted on training data only (and per fold in CV);
  2. the 0.20 threshold was chosen by looking at the **test** set → now the threshold is chosen from out-of-fold *training* predictions (max F1 subject to recall ≥ 0.50), then reported once on the untouched test set.
- Model selection by 5-fold CV on the training set (ROC-AUC / PR-AUC): Logistic Regression 0.595 / 0.336, Random Forest 0.573 / 0.307, Gradient Boosting default 0.509 / 0.265, regularised GB 0.551 / 0.289 → **Logistic Regression** selected, threshold **0.36**.
- Held-out synthetic test set at threshold 0.36: precision 0.27, **recall 0.837**, F1 0.408, ROC-AUC 0.586, PR-AUC 0.334 (prevalence 0.245).
- **What this really means:** discrimination is weak (ROC-AUC ≈ 0.59). "Flag everything" already gets F1 ≈ 0.394, so the model is only marginally better than that trivial baseline on this synthetic set. Your earlier headline (GB, threshold 0.20: recall 0.612, F1 0.403) was reproduced from the notebook outputs and is kept as reference, but it came from a leaky procedure and does not beat the baseline either. The most likely reason is that the synthetic labels have little learnable signal, not that the pipeline is wrong. Do not present these numbers as real-world accuracy.
- Full numbers: `ml/models/training_report.json`.

## Testing status

Everything below was actually executed during development (outputs saved in `tests/results/`):

| Suite | Result |
|---|---|
| ML + priority engine (pytest) | 14 / 14 passed |
| Backend API integration (node:test, Express + Mongoose + ML service) | 46 / 46 passed (37 core + 9 forgot-password/OTP incl. a real local SMTP server) – auth, RBAC, verification, donations, uploads, requests, accept/reject, concurrency, expiry, priority recalculation, safety override, admin, ML-outage fallback, OTP reset flow |
| Browser UI end-to-end (Playwright, Chromium) | all checks passed – every page of every role loads without console errors, donor create → receiver request → donor accept → pickup → complete → history, unverified receiver blocked, role redirect, mobile layout |

**Important caveat:** the build environment had no MongoDB installation available, so the database tests ran against **FerretDB 1.24 (SQLite backend)**, an open-source MongoDB-compatible server, not a real `mongod`. The code uses only standard Mongoose/MongoDB operations, but you should re-run `npm test` on your own MongoDB. (During testing, FerretDB exposed a non-atomic update race; the accept endpoint therefore has three layers of protection – an atomic conditional update, a conditional status flip, and an in-process per-donation lock with an invariant check. On a real single-node MongoDB the conditional update is atomic.)

## 18. Known limitations

- ML model is trained on synthetic data and has weak discrimination (see above); it is decision support only and not validated on real donations.
- Priority thresholds are demo rules, not validated universal values.
- Distances use coordinates when given, otherwise **estimated** from approximate city centres (8 Telangana cities built in). No paid geocoding or maps are used; a map/geocoding provider is an optional future integration.
- The ML model knows 5 cities; others still work but return a warning.
- Notifications are in-app only; the only e-mail sent is the forgot-password OTP and it needs your own SMTP account. The SMTP path was tested against a local test SMTP server, **not** against Gmail or another real provider. No SMS. The accept lock is per Node process; run a single backend instance (or move to MongoDB transactions on a replica set) for multi-instance deployments.
- Images are stored on local disk (≤ 2 MB each, ≤ 3 per donation); no virus scanning or CDN.
- Verification is a manual admin decision; no document upload or external registry check.
- Not penetration-tested; JWT is kept in `localStorage` (acceptable for a prototype, use httpOnly cookies for production). Tests were run on FerretDB, not real MongoDB.
- No real NGOs, donors, donations or statistics exist; all analytics describe only your local database.

## 19. Future enhancements

Real-data collection and re-training with proper validation; calibration and drift monitoring; geocoding/maps and routing; email/SMS/WhatsApp notifications; document-based NGO verification; food-safety guidance by food type; multi-receiver splitting UI; httpOnly cookie sessions and refresh tokens; MongoDB transactions; CI pipeline; multilingual UI.

---
Licence: MIT (student project).
