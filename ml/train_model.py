"""
Leak-free (re)training of the collection-risk model.

What changed vs. the original notebook (kept in notebooks/ and ml/models/original_prototype/):
  * The notebook fitted the OneHotEncoder on ALL 1,000 rows *before* train_test_split
    (preprocessing leakage). Here preprocessing lives inside a scikit-learn Pipeline and is
    fitted on training data only (and, inside CV, on each training fold only).
  * The notebook picked the 0.20 threshold by looking at the TEST set. Here the threshold is
    chosen from out-of-fold predictions on the TRAINING set, then reported once on the
    untouched held-out test set.
  * Model comparison uses stratified 5-fold CV on the training set only.

The data are SYNTHETIC prototype records. Nothing here is real-world validation.

Usage:  python train_model.py            (from the ml/ directory)
"""
import json, sys, platform, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import joblib
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, confusion_matrix, f1_score,
                             precision_score, recall_score, roc_auc_score, fbeta_score)
from sklearn.model_selection import StratifiedKFold, cross_val_predict, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from schema import CATEGORICAL_FEATURES, NUMERIC_FEATURES, FEATURES, TARGET, TARGET_MAP

ML_DIR = Path(__file__).resolve().parent
DATA_PATH = ML_DIR / "data" / "smart_food_waste_synthetic_dataset.csv"
MODEL_DIR = ML_DIR / "models"
SEED = 42


def make_pipeline(estimator, scale_numeric=False):
    num = StandardScaler() if scale_numeric else "passthrough"
    pre = ColumnTransformer(
        [("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES),
         ("num", num, NUMERIC_FEATURES)]
    )
    return Pipeline([("preprocess", pre), ("model", estimator)])


def candidates():
    return {
        "Logistic Regression": make_pipeline(
            LogisticRegression(max_iter=2000, class_weight="balanced"), scale_numeric=True),
        "Random Forest": make_pipeline(
            RandomForestClassifier(n_estimators=300, min_samples_leaf=8, class_weight="balanced_subsample",
                                   random_state=SEED, n_jobs=1)),
        "Gradient Boosting (default)": make_pipeline(GradientBoostingClassifier(random_state=SEED)),
        "Gradient Boosting (regularised)": make_pipeline(
            GradientBoostingClassifier(n_estimators=150, learning_rate=0.05, max_depth=2,
                                       subsample=0.8, random_state=SEED)),
    }


def metrics_at(y_true, proba, thr):
    pred = (proba >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, pred, labels=[0, 1]).ravel()
    return {
        "threshold": round(float(thr), 4),
        "precision": round(float(precision_score(y_true, pred, zero_division=0)), 3),
        "recall": round(float(recall_score(y_true, pred, zero_division=0)), 3),
        "f1": round(float(f1_score(y_true, pred, zero_division=0)), 3),
        "f2": round(float(fbeta_score(y_true, pred, beta=2, zero_division=0)), 3),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def pick_threshold(y_true, proba, min_recall=0.50):
    """Max F1 on out-of-fold TRAIN probabilities subject to recall >= min_recall.
    (Plain F1/F2 maximisation degenerates to 'flag everything' on this weak-signal data.)"""
    best = None
    for t in np.round(np.arange(0.05, 0.80, 0.01), 2):
        pred = (proba >= t).astype(int)
        if recall_score(y_true, pred) >= min_recall:
            f = f1_score(y_true, pred)
            if best is None or f > best[1]:
                best = (float(t), f)
    return best[0] if best else 0.5


def legacy_reproduction(df):
    """Re-run the ORIGINAL notebook procedure (encoder fitted before the split) for comparison."""
    X = df[FEATURES]
    y = df[TARGET].map(TARGET_MAP)
    enc = ColumnTransformer([("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES)],
                            remainder="passthrough")
    Xe = enc.fit_transform(X)  # <-- leakage: fitted on all rows
    Xtr, Xte, ytr, yte = train_test_split(Xe, y, test_size=0.2, random_state=SEED, stratify=y)
    gb = GradientBoostingClassifier(random_state=SEED).fit(Xtr, ytr)
    p = gb.predict_proba(Xte)[:, 1]
    return {"note": "Original notebook procedure re-run with the installed scikit-learn version "
                    "(encoder fitted before the split; threshold inspected on the test set).",
            "gradient_boosting_default": {"roc_auc": round(float(roc_auc_score(yte, p)), 3),
                                          **metrics_at(yte, p, 0.20)}}


def main():
    df = pd.read_csv(DATA_PATH)
    assert df.isna().sum().sum() == 0, "unexpected missing values"
    X = df[FEATURES]
    y = df[TARGET].map(TARGET_MAP)
    assert y.notna().all()

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.20, random_state=SEED, stratify=y)
    print(f"train={len(X_train)} test={len(X_test)} prevalence train={y_train.mean():.3f} test={y_test.mean():.3f}")

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    cv_rows, oof = [], {}
    for name, pipe in candidates().items():
        p = cross_val_predict(pipe, X_train, y_train, cv=cv, method="predict_proba")[:, 1]
        oof[name] = p
        cv_rows.append({"model": name,
                        "cv_roc_auc": round(float(roc_auc_score(y_train, p)), 3),
                        "cv_pr_auc": round(float(average_precision_score(y_train, p)), 3)})
        print(cv_rows[-1])
    best = max(cv_rows, key=lambda r: r["cv_pr_auc"])["model"]
    print("selected:", best)

    thr = pick_threshold(y_train, oof[best])
    final = candidates()[best].fit(X_train, y_train)          # preprocessing fitted on training data only
    p_test = final.predict_proba(X_test)[:, 1]
    test_metrics = {
        "roc_auc": round(float(roc_auc_score(y_test, p_test)), 3),
        "pr_auc": round(float(average_precision_score(y_test, p_test)), 3),
        "baseline_pr_auc_prevalence": round(float(y_test.mean()), 3),
        "at_selected_threshold": metrics_at(y_test, p_test, thr),
        "at_original_notebook_threshold_0.20": metrics_at(y_test, p_test, 0.20),
        "at_0.50_for_reference": metrics_at(y_test, p_test, 0.50),
        "proba_quantiles": {str(q): round(float(np.quantile(p_test, q)), 3) for q in (0.5, 0.75, 0.9, 0.95, 1.0)},
    }
    print(json.dumps(test_metrics, indent=2))

    MODEL_DIR.mkdir(exist_ok=True)
    joblib.dump(final, MODEL_DIR / "risk_pipeline.joblib")   # train-only model => reported test metrics describe this artefact
    (MODEL_DIR / "risk_threshold.json").write_text(json.dumps({"threshold": thr}, indent=2))
    pre = final.named_steps["preprocess"]
    cats = {c: list(map(str, cat)) for c, cat in zip(CATEGORICAL_FEATURES, pre.named_transformers_["cat"].categories_)}
    # Risk bands for the UI/engine: quantiles of out-of-fold TRAIN scores (prototype convention, not validated).
    bands = {"low_max": round(float(np.quantile(oof[best], 0.33)), 3),
             "high_min": round(float(np.quantile(oof[best], 0.75)), 3)}
    meta = {
        "model_name": best, "threshold": thr, "risk_bands": bands,
        "features": CATEGORICAL_FEATURES + NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES, "numeric_features": NUMERIC_FEATURES,
        "categories": cats,
        "numeric_ranges_in_training": {c: [float(df[c].min()), float(df[c].max())] for c in NUMERIC_FEATURES},
        "label_map": {"0": "Collected", "1": "Uncollected"},
        "sklearn_version": sklearn.__version__,
        "trained_on": "synthetic prototype dataset (1,000 records)",
        "trained_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    (MODEL_DIR / "model_meta.json").write_text(json.dumps(meta, indent=2))
    report = {
        "generated_at": meta["trained_at"], "sklearn_version": sklearn.__version__,
        "data_note": "SYNTHETIC prototype dataset (1,000 records). Not real-world data.",
        "split": {"train": int(len(X_train)), "test": int(len(X_test)),
                  "train_uncollected_rate": round(float(y_train.mean()), 3), "test_uncollected_rate": round(float(y_test.mean()), 3)},
        "cross_validation_on_train": cv_rows, "selected_model": best, "selected_threshold": thr,
        "threshold_rule": "max F1 on out-of-fold TRAIN probabilities subject to recall>=0.50; test set was NOT used to choose it",
        "risk_bands": bands, "heldout_test": test_metrics,
        "trivial_baseline_flag_everything": {"precision": round(float(y_test.mean()), 3), "recall": 1.0,
                                             "f1": round(float(2 * y_test.mean() / (1 + y_test.mean())), 3),
                                             "note": "Flagging every donation as Uncollected already gives this F1; the model's F1 is barely above it."},
        "legacy_reproduction": legacy_reproduction(df),
        "original_notebook_reference": {
            "note": "Values read from the original notebook outputs; preserved, not re-derived.",
            "gradient_boosting_threshold_0.20": {"precision": 0.3, "recall": 0.612, "f1": 0.403},
            "issue_1": "ColumnTransformer was fit on the full dataset before train_test_split.",
            "issue_2": "Threshold 0.20 was chosen by inspecting held-out test metrics."},
    }
    (MODEL_DIR / "training_report.json").write_text(json.dumps(report, indent=2))
    print("saved artefacts to", MODEL_DIR)


if __name__ == "__main__":
    sys.exit(main())
