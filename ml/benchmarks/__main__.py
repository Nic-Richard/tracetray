import argparse
import json
from pathlib import Path
import platform
import subprocess
import sys

import numpy as np
import pandas as pd
import sklearn
from scipy.optimize import linear_sum_assignment
from sklearn.metrics import adjusted_rand_score

import analyze
from .data import continuous_measures, desktop_visits, planted_visits


def cluster_frame(frame, truth=None, fill_seed=42, engineered=False):
    measures = frame if engineered else analyze.engineer_desktop_features(frame)
    features = list(frame.columns) if engineered else analyze.DESKTOP_ENGINEERED_FEATURES
    X, used, transformed = analyze.clustering_matrix(measures, features, fill_seed=fill_seed)
    size = analyze.min_group_size(len(frame))
    _, k, labels, sil, _, stability, verdict = analyze.cluster(X, analyze.compute_k_range(len(frame), size), size)
    snapshot = {"spread": dict(zip(used, transformed.std(axis=0).tolist())), "clusters": []}
    for group in sorted(set(labels)):
        mask = labels == group
        snapshot["clusters"].append({"id": int(group), "n": int(mask.sum()),
            "centre": dict(zip(used, transformed[mask].mean(axis=0).tolist())),
            "truth": int(np.bincount(truth[mask]).argmax()) if truth is not None else None})
    return {"k": k, "structure": verdict, "silhouette": round(sil, 4), "stability": round(stability, 4) if stability is not None else None,
            "labels": labels, "snapshot": snapshot}


def summary(values):
    return {"min": round(float(np.min(values)), 4), "mean": round(float(np.mean(values)), 4), "max": round(float(np.max(values)), 4)}


def switch_rate(first, second):
    counts = pd.crosstab(first, second)
    rows, columns = linear_sum_assignment(-counts.to_numpy())
    mapping = {counts.columns[c]: counts.index[r] for r, c in zip(rows, columns)}
    changed = np.array([mapping.get(b, -1) != a for a, b in zip(first, second)])
    return changed


def named_run(frame, labels, truth):
    """What the server's naming reads for one fit: raw group means, standardised centres, spread and effect sizes."""
    measures = analyze.engineer_desktop_features(frame)
    features = analyze.DESKTOP_ENGINEERED_FEATURES
    X, used, transformed = analyze.clustering_matrix(measures, features)
    frame_out = measures[used].copy()
    frame_out["cluster_km"] = labels
    kruskal = analyze.run_kruskal_wallis(frame_out, labels, used)
    clusters = []
    for group in sorted(set(labels)):
        mask = labels == group
        clusters.append({"id": int(group), "n": int(mask.sum()), "label": "", "goal_hits": {}, "top_clicks": [],
            "feature_means": frame_out.loc[mask, used].mean().round(4).to_dict(),
            "centre": dict(zip(used, transformed[mask].mean(axis=0).tolist())),
            "truth": int(np.bincount(truth[mask]).argmax())})
    return {"session_count": int(len(frame)), "structure": "clear", "clusters": clusters,
            "kruskal_wallis": json.loads(kruskal.to_json(orient="records")), "spread": dict(zip(used, transformed.std(axis=0).tolist()))}


def name_stability(seeds, n, resamples):
    """How often a group keeps its name when the same visits are clustered again from a random 80% of them. A group in a
    resample is matched to the full fit by the planted group it mostly holds."""
    runs, owners = [], []
    for seed in range(seeds):
        for kind, (frame, truth) in (("three planted groups", planted_visits(seed + 1000, n, scroll_only=0.15)),
                                     ("overlapping personas", desktop_visits(np.random.default_rng(seed + 1000), n, scroll_only=0.15))):
            full = cluster_frame(frame, truth)
            runs.append(named_run(frame, full["labels"], truth)); owners.append((kind, seed, "full"))
            rng = np.random.default_rng(seed)
            for _ in range(resamples):
                pick = np.sort(rng.choice(len(frame), size=int(len(frame) * 0.8), replace=False))
                part = frame.iloc[pick].reset_index(drop=True)
                labels = cluster_frame(part, truth[pick])["labels"]
                runs.append(named_run(part, labels, truth[pick])); owners.append((kind, seed, "part"))
    out = subprocess.run(["node", str(Path(__file__).with_name("names.cjs"))], input=json.dumps(analyze.json_safe(runs), allow_nan=False), text=True, capture_output=True, check=True)
    names = json.loads(out.stdout)
    kept = {}
    reference = {}
    for run, (kind, seed, role), named in zip(runs, owners, names):
        by_truth = {c["truth"]: named[str(c["id"])] for c in run["clusters"]}
        if role == "full":
            reference[(kind, seed)] = by_truth
        else:
            for truth_group, name in by_truth.items():
                if truth_group in reference[(kind, seed)]:
                    kept.setdefault(kind, []).append(name == reference[(kind, seed)][truth_group])
    return {kind: {"diagnostic_only": True, "datasets": seeds, "resamples_each": resamples, "groups_compared": len(values), "same_name_rate": round(float(np.mean(values)), 4)}
            for kind, values in kept.items()}


def groups_case(seeds, n, fill_seeds):
    aris, no_groups, continuous, switches, missing_switches, fill_aris = [], [], [], [], [], []
    overlapping_personas, forced_personas = [], []
    independent, overlapping = [], []
    for seed in range(seeds):
        frame, truth = planted_visits(seed + 300, n)
        aris.append(adjusted_rand_score(truth, cluster_frame(frame, truth)["labels"]))
        ambiguous, ambiguous_truth = desktop_visits(np.random.default_rng(seed + 300), n, scroll_only=0.15)
        ambiguous_result = cluster_frame(ambiguous, ambiguous_truth)
        overlapping_personas.append(adjusted_rand_score(ambiguous_truth, ambiguous_result["labels"]))
        ambiguous_X, _, _ = analyze.clustering_matrix(analyze.engineer_desktop_features(ambiguous), analyze.DESKTOP_ENGINEERED_FEATURES)
        forced_personas.append(adjusted_rand_score(ambiguous_truth, analyze.fit_kmeans(ambiguous_X, 3).labels_))
        empty, _ = desktop_visits(np.random.default_rng(seed + 500), n, [(1, 0.03, 40, 0.5, 0.5)], scroll_only=0.2)
        no_groups.append(cluster_frame(empty)["structure"])
        continuous.append(cluster_frame(continuous_measures(seed + 600, n), engineered=True)["structure"])

        first, first_truth = planted_visits(seed + 700, n, scroll_only=0.15)
        second, second_truth = planted_visits(seed + 800, n, scroll_only=0.15)
        a, b = cluster_frame(first, first_truth), cluster_frame(second, second_truth)
        independent.append({"before": a["snapshot"], "after": b["snapshot"]})
        pool, pool_truth = planted_visits(seed + 900, n * 2, scroll_only=0.15)
        a = cluster_frame(pool.iloc[:n], pool_truth[:n])
        b = cluster_frame(pool.iloc[n // 2:n + n // 2], pool_truth[n // 2:n + n // 2])
        overlapping.append({"before": a["snapshot"], "after": b["snapshot"]})

        frame = ambiguous
        plain = ambiguous_result
        measures = analyze.engineer_desktop_features(frame)
        missing = measures[[f for f in analyze.FILL_TYPICAL if f in measures]].isna().any(axis=1).to_numpy()
        for fill_seed in range(fill_seeds):
            other = cluster_frame(frame, fill_seed=fill_seed)
            changed = switch_rate(plain["labels"], other["labels"])
            switches.append(changed.mean())
            missing_switches.append(changed[missing].mean() if missing.any() else 0)
            fill_aris.append(adjusted_rand_score(plain["labels"], other["labels"]))
        print(f"Grouping datasets: {seed + 1}/{seeds}", file=sys.stderr, flush=True)

    tracking = subprocess.run(["node", str(Path(__file__).with_name("tracking.cjs"))], input=json.dumps(independent + overlapping),
                              text=True, capture_output=True, check=True)
    tracked = json.loads(tracking.stdout)

    def tracking_summary(rows):
        groups = sum(r["groups"] for r in rows)
        new = sum(r["new_groups"] for r in rows)
        wrong = sum(r["wrong_matches"] for r in rows)
        return {"passed": new == 0 and wrong == 0, "runs": len(rows), "groups": groups, "new_groups": new,
                "false_new_rate": new / groups, "wrong_matches": wrong, "wrong_match_rate": wrong / groups}

    return {
        "three_planted_groups": {"passed": min(aris) >= 0.8, "runs": seeds, "ari": summary(aris)},
        "overlapping_personas": {"diagnostic_only": True, "runs": seeds, "ari": summary(overlapping_personas), "ari_when_forced_to_three": summary(forced_personas)},
        "no_real_groups": {"passed": all(v == "none" for v in no_groups), "runs": seeds,
            "false_group_rate": sum(v != "none" for v in no_groups) / seeds, "confident_group_rate": no_groups.count("clear") / seeds, "verdicts": no_groups},
        "gradual_behaviour": {"passed": "clear" not in continuous, "runs": seeds,
            "confident_group_rate": continuous.count("clear") / seeds, "verdicts": continuous},
        "tracking_independent": tracking_summary(tracked[:seeds]),
        "tracking_overlapping": tracking_summary(tracked[seeds:]),
        "missing_value_seeds": {"passed": float(np.mean(fill_aris)) >= 0.8 and float(np.mean(switches)) <= 0.1,
            "datasets": seeds, "fill_seeds_per_dataset": fill_seeds, "ari": summary(fill_aris),
            "switched_share": summary(switches), "switched_share_among_missing": summary(missing_switches)}
    }


def main():
    parser = argparse.ArgumentParser(description="Run repeatable synthetic ML benchmarks without a database or paid APIs.")
    parser.add_argument("--fast", action="store_true")
    parser.add_argument("--seeds", type=int)
    parser.add_argument("--output")
    args = parser.parse_args()
    seeds = args.seeds or (3 if args.fast else 10)
    if seeds < 1:
        parser.error("seed counts must be positive")
    n = 400 if args.fast else 800
    results = groups_case(seeds, n, 2 if args.fast else 5)
    for kind, case in name_stability(seeds, n, 3 if args.fast else 5).items():
        results[f"name_stability_{kind.replace(' ', '_')}"] = case
    report = {"mode": "fast" if args.fast else "full", "visits_per_dataset": n,
        "versions": {"python": platform.python_version(), "numpy": np.__version__, "sklearn": sklearn.__version__},
        "passed": all(case.get("passed", True) for case in results.values()), "cases": results}
    output = json.dumps(report, indent=2) + "\n"
    if args.output:
        Path(args.output).write_text(output, encoding="utf-8")
    print(output)
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
