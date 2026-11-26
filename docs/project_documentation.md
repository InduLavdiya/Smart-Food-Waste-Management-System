# Project Documentation – Smart Food Waste Management System

*B.Tech capstone prototype. Synthetic ML data; demo accounts are fictional. No real-world validation is claimed.*

## 1. Scope and status
| Requirement area | Status |
|---|---|
| Donor / Receiver / Admin roles with RBAC | Implemented and tested |
| Donation life-cycle incl. Rejected / Cancelled / Expired | Implemented and tested |
| Verified-receiver-only requests, capacity and quantity checks | Implemented and tested |
| Concurrency-safe acceptance | Implemented; tested on FerretDB (MongoDB-compatible), **re-run on real MongoDB recommended** |
| Separate Flask ML service (`/predict`, `/health`, validation, error JSON) | Implemented and tested |
| Leak-free retraining with Pipeline, stratified split, saved threshold | Implemented (`ml/train_model.py`) |
| Dynamic priority and action recommendation (explainable, configurable, recalculated) | Implemented and tested |
| 20+ UI pages, charts, empty/loading/error states | Implemented; every page opened and exercised in headless Chromium |
| Forgot password with e-mail OTP (login page link, OTP, reset) | Implemented and tested; real inbox delivery needs your SMTP settings (tested with a local SMTP server only) |
| SMS, maps, geocoding, document verification | **Not implemented** (in-app notifications and city-centre distance fallback instead) |

## 2. ML work
### Input review
Your notebook, dataset (1,000 × 13, 754 Collected / 246 Uncollected, no nulls, no duplicates) and the three `.pkl` files were inspected. Two methodological problems were found:
1. **Preprocessing leakage** – `ColumnTransformer.fit_transform(X)` ran on the full data before `train_test_split`.
2. **Threshold selected on the test set** – 0.20 was picked by reading test-set precision/recall/F1.

The saved `.pkl` files were left untouched in `ml/models/original_prototype/` and the notebook in `notebooks/`.

### What was rebuilt
`ml/train_model.py`: stratified 80/20 split → 5-fold stratified CV on the training set to compare Logistic Regression, Random Forest, Gradient Boosting (default) and a regularised Gradient Boosting using ROC-AUC and PR-AUC → refit the winner on the training set → pick the threshold from out-of-fold training probabilities (max F1 subject to recall ≥ 0.50, because missing an at-risk donation is costlier than a false alert) → evaluate once on the held-out test set → save `risk_pipeline.joblib`, `risk_threshold.json`, `model_meta.json`, `training_report.json`.

### Results (synthetic held-out test set, n = 200, 49 positives)
| | value |
|---|---|
| Selected model | Logistic Regression |
| Threshold | 0.36 |
| Precision / Recall / F1 (Uncollected) | 0.27 / 0.837 / 0.408 |
| Confusion matrix (TN FP FN TP) | 40 / 111 / 8 / 41 |
| ROC-AUC / PR-AUC | 0.586 / 0.334 (prevalence 0.245) |
| "Flag everything" baseline | precision 0.245, recall 1.0, F1 0.394 |
| Original notebook (GB, thr 0.20, leaky) | precision 0.30, recall 0.612, F1 0.403 (as reported) |

**Interpretation.** The corrected pipeline does not improve on the notebook's headline numbers and neither is meaningfully above the trivial baseline; discrimination is weak. This is a property of the synthetic dataset (little learnable signal) rather than evidence the approach works or fails in practice. The deliverable's value is the *integration* (a consistent, leak-free pipeline and an explainable decision layer), not model accuracy. The UI labels risk as coming from a prototype model trained on synthetic data.

## 3. Priority / action engine
Score (0-100+) = risk points (High 40 / Medium 20) + time points (≤1 h: 35, ≤3 h: 20, ≤6 h: 8) + no suitable receiver 15 + capacity shortfall 10 + far nearest receiver (> 15 km) 5 + large quantity (≥ 50 kg) 5 + perishable at room temperature 5. Priority: High ≥ 55, Medium ≥ 30, else Low. **Urgent** if (High risk and ≤ 1.5 h left) or score ≥ 75 or (≤ 1 h left and no receiver / capacity shortfall). Actions: find/notify eligible receivers when none are suitable; split among multiple receivers when capacity < quantity; contact nearest receiver when urgent; keep food properly stored; no pickup for expired/unsafe donations. All numbers are in `DEFAULT_CONFIG` and are **prototype decision rules**.

## 4. Database design
| Collection | Key fields |
|---|---|
| `users` | name, email (unique), passwordHash (bcrypt), role, status, phone, businessName/donorType, location, isDemo |
| `receiverorganizations` | user (unique ref), orgName, orgType, registrationNumber, capacityKg, acceptedCategories, storageCapabilities, isAvailable, location, verificationStatus (pending/verified/rejected), verificationNote, verifiedAt |
| `donations` | donor ref, foodName, category, quantityKg, remainingQuantityKg, availableFrom, pickupDeadline, location, storageCondition, perishable, ingredients, allergenInfo, images, status, statusReason, risk{probability, level, prediction, source, computedAt}, priority{level, urgent, score, recommendedAction, actions, reasons, context}, isDemo |
| `pickuprequests` | donation, donor, receiver, organization, requestedQuantityKg, status, message, proposedPickupTime, openKey (unique), timestamps per transition |
| `passwordresets` | user (unique), otpHash (keyed hash, never the OTP), expiresAt, attempts, sentAt |
| `notifications` | user, type, title, message, link, read |

## 5. Test summary
See README "Testing status" and `tests/results/`. Counts: pytest 14/14, backend integration 46/46 (incl. 9 OTP tests), browser UI all checks passed.
Not tested: real MongoDB server, load/performance, cross-browser (only Chromium), accessibility audit, penetration testing, real-world ML validation.

## 6. Academic-honesty checklist
- Synthetic data identified as synthetic in code, UI and docs. ✔
- Demo accounts exist only after `npm run seed:demo`, are flagged `isDemo`, and `node ../database/seed.js --reset-demo` removes them. ✔
- No invented NGOs, partnerships, donations, statistics or integrations. ✔
- Analytics screens carry a banner that figures describe only the local database. ✔
