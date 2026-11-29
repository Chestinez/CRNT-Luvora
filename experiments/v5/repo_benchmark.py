"""Same-cohort ranking benchmark for the isolated repository adapters."""
import argparse
from collections import Counter
from importlib.metadata import PackageNotFoundError, version
import json
from math import isfinite, log2
from pathlib import Path
import random
from statistics import fmean, median
from time import perf_counter

from external import implicit_score, lightfm_score, recbole_score

RESULTS = Path(__file__).resolve().parent / "results"
PACKAGE_MODELS = {"implicit": implicit_score, "lightfm": lightfm_score, "recbole": recbole_score}
POSITIVE = 1


def dcg(grades, k):
    return sum((2 ** grade - 1) / log2(index + 2) for index, grade in enumerate(grades[:k]))


def metric(ranked, ideal, key, k):
    maximum = dcg(ideal[key], k)
    return dcg([item["label"][key] for item in ranked], k) / maximum if maximum else None


def mean_known(values):
    known = [value for value in values if value is not None]
    return fmean(known) if known else None


def history(data):
    # Stable latest feedback per exposed pair; unseen pairs have no observation.
    pairs = {(event["viewer"], event["target"]): event["label"] for event in data["train"]}
    activity = Counter(viewer for (viewer, _), y in pairs.items() if y == POSITIVE)
    popularity = Counter(target for (_, target), y in pairs.items() if y == POSITIVE)
    return pairs, activity, popularity


def harmonic(features):
    forward, reverse = features["forwardFit"], features["reverseFit"]
    return 2 * forward * reverse / (forward + reverse) if forward + reverse else 0.0


def signed_mf(size, pairs, seed):
    """Small NumPy comparator trained on actual positive and explicit negative rows."""
    import numpy as np

    rng = np.random.default_rng(seed)
    examples = np.array([(u, i, y) for (u, i), y in pairs.items()], dtype=np.int32)
    users = rng.normal(0, 0.1, size=(size, 16))
    items = rng.normal(0, 0.1, size=(size, 16))
    user_bias = np.zeros(size)
    item_bias = np.zeros(size)
    for _ in range(24):
        for batch in np.array_split(rng.permutation(len(examples)), max(1, len(examples) // 256)):
            viewer, target, label = examples[batch].T
            p, q = users[viewer], items[target]
            logits = np.sum(p * q, axis=1) + user_bias[viewer] + item_bias[target]
            error = 1 / (1 + np.exp(-np.clip(logits, -30, 30))) - (label > 0)
            np.add.at(users, viewer, -0.04 * (error[:, None] * q + 0.01 * p))
            np.add.at(items, target, -0.04 * (error[:, None] * p + 0.01 * q))
            np.add.at(user_bias, viewer, -0.04 * error)
            np.add.at(item_bias, target, -0.04 * error)
    return lambda viewer, candidates: (items[candidates] @ users[viewer] + user_bias[viewer] + item_bias[candidates]).tolist()


def measure(data, score, activity):
    rows = []
    times = []
    exposed = set()
    for query in data["queries"]:
        viewer, pool = query["viewer"], query["eligible"]
        start = perf_counter()
        values = [float(value) for value in score(viewer, pool)]
        times.append(1000 * (perf_counter() - start))
        if len(values) != len(pool) or not all(isfinite(value) for value in values):
            raise ValueError("Ranker returned missing or non-finite scores")
        ranked = [item for _, item in sorted(zip(values, pool), key=lambda pair: (-pair[0], pair[1]["id"]))]
        exposed.update(item["id"] for item in ranked[:10])
        ideal = {key: sorted((item["label"][key] for item in pool), reverse=True)
                 for key in ("forward", "reverse", "mutual")}
        rows.append({"viewer": viewer, "positiveHistory": activity[viewer],
                     "mutual5": metric(ranked, ideal, "mutual", 5),
                     "mutual10": metric(ranked, ideal, "mutual", 10),
                     "forward10": metric(ranked, ideal, "forward", 10),
                     "reverse10": metric(ranked, ideal, "reverse", 10)})
    metrics = {key: mean_known(row[key] for row in rows) for key in ("mutual5", "mutual10", "forward10", "reverse10")}
    cold = [row for row in rows if not row["positiveHistory"]]
    sparse = [row for row in rows if 0 < row["positiveHistory"] <= 5]
    metrics.update({"queries": len(rows), "coldQueries": len(cold), "sparseQueries": len(sparse),
                    "coldMutual10": mean_known(row["mutual10"] for row in cold),
                    "sparseMutual10": mean_known(row["mutual10"] for row in sparse),
                    "catalogueCoverage": len(exposed) / len(data["profiles"]),
                    "scoreMsP50": median(times), "scoreMsP95": sorted(times)[max(0, (95 * len(times) + 99) // 100 - 1)]})
    return metrics, rows


def paired(rows, baseline):
    deltas = [row["mutual10"] - other["mutual10"] for row, other in zip(rows, baseline)
              if row["mutual10"] is not None and other["mutual10"] is not None]
    if len(deltas) < 2:
        return None
    rng = random.Random(8209)
    draws = sorted(fmean(rng.choices(deltas, k=len(deltas))) for _ in range(1200))
    return {"mean": fmean(deltas), "bootstrap95": [draws[29], draws[1169]], "labelledQueries": len(deltas)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["all", *PACKAGE_MODELS, "native"], default="all")
    parser.add_argument("--input", type=Path, default=RESULTS / "model-input.json")
    parser.add_argument("--output", type=Path, default=RESULTS / "repo-metrics.json")
    args = parser.parse_args()
    data = json.loads(args.input.read_text(encoding="utf-8"))
    pairs, activity, popularity = history(data)
    models = {"structured": lambda viewer, pool: [p["features"]["base"] for p in pool],
              "fixed80": lambda viewer, pool: [p["features"]["fixed"] for p in pool],
              "reciprocal_harmonic": lambda viewer, pool: [harmonic(p["features"]) for p in pool],
              "reciprocal_minimum": lambda viewer, pool: [min(p["features"]["forwardFit"], p["features"]["reverseFit"]) for p in pool],
              "popularity_same_training": lambda viewer, pool: [popularity[p["id"]] for p in pool]}
    results = {}
    baseline = measure(data, models["fixed80"], activity)[1]
    for name, predict in models.items():
        metrics, rows = measure(data, predict, activity)
        results[name] = {"status": "ran", "metrics": metrics, "vsFixed80": paired(rows, baseline)}

    def record(name, predict, training_ms, released):
        metrics, rows = measure(data, lambda viewer, pool: predict(viewer, [p["id"] for p in pool]), activity)
        results[name] = {"status": "ran", "version": released, "trainingMs": training_ms,
                         "metrics": metrics, "vsFixed80": paired(rows, baseline)}
        fallback, fallback_rows = measure(data, lambda viewer, pool:
            predict(viewer, [p["id"] for p in pool]) if activity[viewer] else models["fixed80"](viewer, pool), activity)
        results[name]["fixed80ColdFallback"] = {"metrics": fallback, "vsFixed80": paired(fallback_rows, baseline)}

    if args.engine in ("all", "native"):
        try:
            released = version("numpy")
            for seed in [57, 113, 221]:
                start = perf_counter()
                predict = signed_mf(data["size"], pairs, seed)
                record("native_signed_mf_" + str(seed), predict, 1000 * (perf_counter() - start), released)
        except (ImportError, PackageNotFoundError) as error:
            results["native_signed_mf"] = {"status": "blocked", "reason": str(error)}

    for name, train in PACKAGE_MODELS.items():
        if args.engine not in ("all", name):
            continue
        try:
            released = version(name)
            start = perf_counter()
            predict = train({key: data[key] for key in ("size", "profiles", "train")})
            record(name, predict, 1000 * (perf_counter() - start), released)
        except (ImportError, PackageNotFoundError) as error:
            results[name] = {"status": "blocked", "reason": str(error)}
        except Exception as error:
            results[name] = {"status": "failed_runtime", "reason": f"{type(error).__name__}: {error}"}
    output = {"dataset": data["datasetId"], "cutoffDay": data["day"], "profiles": len(data["profiles"]),
              "queries": len(data["queries"]), "trainRows": len(data["train"]), "distinctPairs": len(pairs),
              "positivePairs": sum(y > 0 for y in pairs.values()), "explicitRejectionPairs": sum(y < 0 for y in pairs.values()),
              "results": results}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({name: {"status": row["status"], "mutual10": row.get("metrics", {}).get("mutual10")}
                      for name, row in results.items()}, indent=2))


if __name__ == "__main__":
    main()

