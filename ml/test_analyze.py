import contextlib
import io
import json
import os
import tempfile
import unittest
from unittest import mock

import numpy as np
import pandas as pd
from sklearn.metrics import adjusted_rand_score

import analyze
import field
import group_shifts


def desktop_visits(rng, n, types, scroll_only=0.0):
    """types: list of (share, clicks a second, seconds on page, page depth, cursor speed)."""
    shares = np.array([t[0] for t in types])
    truth = rng.choice(len(types), size=n, p=shares / shares.sum())
    rows = []
    for i, t in enumerate(truth):
        _, click_rate, seconds, depth, speed = types[t]
        secs = float(np.exp(rng.normal(np.log(seconds), 0.5)))
        moves = 0 if rng.random() < scroll_only else int(rng.poisson(secs * 2) + 1)
        clicks = int(rng.poisson(secs * click_rate))
        grid = {f"grid_{r}_{c}": float(rng.random() * moves) for r in range(3) for c in range(3)} if moves else {}
        rows.append({
            "session_id": f"s{i}", "duration_ms": secs * 1000, "active_ms": secs * 1000, "mouse_moves": moves,
            "cursor_pauses": int(rng.poisson(secs * 0.1)) if moves else 0, "clicks": clicks,
            "total_cursor_distance": moves * 60.0, "avg_cursor_velocity": float(rng.normal(speed, speed / 5)) if moves else 0.0,
            "dwell_before_click": float(rng.normal(900, 200)) if clicks and moves else 0.0,
            "scroll_depth_reached": float(np.clip(rng.normal(depth, 0.1), 0.05, 1)),
            "scroll_direction_changes": int(rng.poisson(secs * 0.02)), "scroll_bursts": 1, **grid,
        })
    return pd.DataFrame(rows), truth


def groups(df):
    features = analyze.engineer_desktop_features(df)
    X, _, _ = analyze.clustering_matrix(features, analyze.DESKTOP_ENGINEERED_FEATURES)
    min_size = analyze.min_group_size(len(df))
    _, k, labels, _, _, _, verdict = analyze.cluster(X, analyze.compute_k_range(len(df), min_size), min_size)
    return k, labels, verdict


class ClusteringTest(unittest.TestCase):
    def test_visits_without_cursor_movement_are_not_a_group_of_their_own(self):
        rng = np.random.default_rng(1)
        df, _ = desktop_visits(rng, 600, [(1, 0.03, 40, 0.5, 0.5)], scroll_only=0.2)
        features = analyze.engineer_desktop_features(df)
        self.assertTrue(features.loc[df["mouse_moves"] == 0, "top_zone_ratio"].isna().all(), "unknown, not zero")
        _, labels, verdict = groups(df)
        self.assertEqual(verdict, "none")
        for group in set(labels):
            share = (df["mouse_moves"][labels == group] == 0).mean()
            self.assertLess(share, 0.6, "a group made of scroll-only visits")

    def test_real_groups_are_found(self):
        rng = np.random.default_rng(2)
        df, truth = desktop_visits(rng, 600, [(0.6, 0.1, 30, 0.5, 0.9), (0.4, 0.01, 150, 0.9, 0.2)], scroll_only=0.15)
        k, labels, verdict = groups(df)
        self.assertEqual(k, 2)
        self.assertIn(verdict, ("clear", "some"))
        self.assertGreater(adjusted_rand_score(truth, labels), 0.8)

    def test_same_visits_give_the_same_groups(self):
        df, _ = desktop_visits(np.random.default_rng(3), 300, [(1, 0.03, 40, 0.5, 0.5)], scroll_only=0.3)
        self.assertEqual(groups(df)[1].tolist(), groups(df.copy())[1].tolist())


    def test_shifts_find_a_group_that_appears_and_stay_quiet_otherwise(self):
        rng = np.random.default_rng(5)
        now = 100 * group_shifts.WEEK_MS
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=3000)
        values = rng.normal(1, 0.2, size=(3000, 1))
        quiet = rng.integers(0, 2, size=3000)
        steady = group_shifts.shifts(start, quiet, values, ["click_rate"], now)
        self.assertTrue(all(g["event"] is None for g in steady["groups"].values()))
        recent = start > now - 4 * group_shifts.WEEK_MS
        labels = np.where(recent & (rng.random(3000) < 0.3), 2, quiet)
        shifted = group_shifts.shifts(start, labels, values, ["click_rate"], now)
        self.assertEqual(shifted["groups"]["2"]["event"], "appeared")
        self.assertGreater(shifted["groups"]["2"]["since"], now - 5 * group_shifts.WEEK_MS)

    def test_shifts_date_a_step_change_in_a_groups_share(self):
        rng = np.random.default_rng(7)
        now = 100 * group_shifts.WEEK_MS
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=3000)
        recent = start > now - 3 * group_shifts.WEEK_MS
        labels = (rng.random(3000) < np.where(recent, 0.45, 0.3)).astype(int)
        group = group_shifts.shifts(start, labels, rng.normal(size=(3000, 1)), ["click_rate"], now)["groups"]["1"]
        self.assertEqual(group["event"], "grew")
        self.assertAlmostEqual(group["to"], 0.45, delta=0.05)
        self.assertGreater(group["since"], now - 4 * group_shifts.WEEK_MS)

    def test_a_rise_that_falls_back_is_reported_as_steps(self):
        rng = np.random.default_rng(11)
        now = 100 * group_shifts.WEEK_MS
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=4000)
        age = (now - start) // group_shifts.WEEK_MS
        labels = (rng.random(4000) < np.where((age >= 4) & (age < 8), 0.45, 0.25)).astype(int)
        group = group_shifts.shifts(start, labels, rng.normal(size=(4000, 1)), ["click_rate"], now)["groups"]["1"]
        self.assertEqual(len(group["steps"]), 3)
        for step, share in zip(group["steps"], [0.25, 0.45, 0.25]):
            self.assertAlmostEqual(step["share"], share, delta=0.04)

    def test_a_shift_made_of_borderline_visits_is_dropped(self):
        rng = np.random.default_rng(12)
        now = 100 * group_shifts.WEEK_MS
        n = 3000
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=n)
        recent = start > now - 4 * group_shifts.WEEK_MS
        labels = rng.integers(0, 2, size=n)
        X = np.column_stack([np.where(labels == 1, 2.0, -2.0) + rng.normal(0, 0.4, n), rng.normal(0, 0.4, n)])
        # Recent visits that only just fall on group 1's side.
        edge = recent & (rng.random(n) < 0.3)
        labels[edge], X[edge, 0] = 1, rng.uniform(0.05, 0.3, edge.sum())
        result = group_shifts.shifts(start, labels, X, ["a", "b"], now, X)
        self.assertIsNone(result["groups"]["1"]["event"])

    def test_map_moves_only_groups_whose_behaviour_really_changed(self):
        rng = np.random.default_rng(8)
        now = 100 * group_shifts.WEEK_MS
        n = 2400
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=n)
        labels = rng.integers(0, 2, size=n)
        values = rng.normal(1, 0.15, size=(n, 3))
        values[labels == 1] += 1.5
        values[(labels == 1) & (start > now - 4 * group_shifts.WEEK_MS), 0] *= 0.5
        X = (values - values.mean(axis=0)) / values.std(axis=0)
        result = group_shifts.shifts(start, labels, values, ["a", "b", "c"], now, X)
        frames = result["map"]["frames"]
        self.assertEqual(len(frames), len(result["bins"]))
        self.assertTrue(0 < result["map"]["explained"] <= 1)
        self.assertAlmostEqual(sum(result["map"]["components"]), result["map"]["explained"], places=2)
        self.assertEqual(set(result["map"]["loadings"]), {"a", "b", "c"})
        self.assertTrue(all(abs(v) <= 1.01 for pair in result["map"]["loadings"].values() for v in pair))
        self.assertTrue(all(abs(c) <= 1.15 for f in frames for x, y, _ in f["points"] for c in (x, y)))
        self.assertEqual(len({tuple(f["centres"]["0"]) for f in frames}), 1)
        first, last = np.array(frames[0]["centres"]["1"]), np.array(frames[-1]["centres"]["1"])
        self.assertGreater(np.linalg.norm(last - first), 0.1)

    def test_goal_change_splits_into_who_visits_and_how_they_behave(self):
        rng = np.random.default_rng(9)
        now = 100 * group_shifts.WEEK_MS
        n = 4000
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=n)
        recent = start > now - 4 * group_shifts.WEEK_MS
        # Instagram visits arrive only recently, and they're mostly in group 1.
        sources = np.where(recent & (rng.random(n) < 0.35), "Instagram", "Google")
        labels = np.where(sources == "Instagram", (rng.random(n) < 0.9).astype(int), (rng.random(n) < 0.3).astype(int))
        reached = rng.random(n) < np.where(labels == 1, 0.1, 0.4)
        result = group_shifts.shifts(start, labels, rng.normal(size=(n, 1)), ["click_rate"], now, None, reached, sources)
        impact = result["impact"]
        self.assertAlmostEqual(impact["mix"][0] + impact["behaviour"][0], impact["total"][0], places=3)
        self.assertLess(impact["mix"][2], 0)
        self.assertLessEqual(impact["behaviour"][1], 0)
        self.assertGreaterEqual(impact["behaviour"][2], 0)
        drivers = result["groups"]["1"]["sources"]["drivers"]
        self.assertEqual(drivers[0]["source"], "Instagram")
        self.assertGreater(drivers[0]["part"], 0.5)

    def test_a_shift_within_every_source_names_no_source(self):
        rng = np.random.default_rng(10)
        now = 100 * group_shifts.WEEK_MS
        n = 4000
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=n)
        recent = start > now - 4 * group_shifts.WEEK_MS
        sources = rng.choice(["Google", "Instagram", "no referrer"], size=n, p=[0.5, 0.2, 0.3])
        labels = (rng.random(n) < np.where(recent, 0.5, 0.3)).astype(int)
        group = group_shifts.shifts(start, labels, rng.normal(size=(n, 1)), ["click_rate"], now, None, None, sources)["groups"]["1"]
        self.assertEqual(group["event"], "grew")
        self.assertEqual(group["sources"]["drivers"], [])
        self.assertGreater(group["sources"]["within"][1], 0)

    def test_shifts_report_drift_inside_a_group(self):
        rng = np.random.default_rng(6)
        now = 100 * group_shifts.WEEK_MS
        start = now - rng.integers(0, 12 * group_shifts.WEEK_MS, size=2000)
        labels = np.zeros(2000, dtype=int)
        values = rng.normal(2, 0.3, size=(2000, 1))
        values[start > now - 4 * group_shifts.WEEK_MS] *= 0.6
        drift = group_shifts.shifts(start, labels, values, ["dwell_before_click"], now)["groups"]["0"]["drift"]
        self.assertEqual(drift[0]["feature"], "dwell_before_click")
        self.assertLess(drift[0]["change"], -0.3)


class GoalActionTest(unittest.TestCase):
    def test_goal_clicks_count_when_groups_are_described_but_not_when_formed(self):
        rng = np.random.default_rng(1)
        rows = []
        for i in range(120):
            slow = i % 2
            row = {"session_id": str(i), "duration_ms": 20000, "active_ms": 20000, "clicks": 0, "goal_actions": 1,
                   "mouse_moves": int(rng.integers(30, 40)) * (1 + 5 * slow), "cursor_pauses": 2, "total_cursor_distance": 4000,
                   "scroll_depth_reached": 0.3 + 0.6 * slow, "scroll_direction_changes": 1, "scroll_bursts": 1 + 4 * slow,
                   "dwell_before_click": 0, "grid_0_0": 5, "grid_1_1": 5, "goal_hits": [], "click_targets": []}
            rows.append(row)
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "dataset_t_desktop.json"), "w") as f:
                json.dump(rows, f)
            with mock.patch.object(analyze, "DATASET_DIR", directory), contextlib.redirect_stdout(io.StringIO()):
                _, _, means, _, info = analyze.main("desktop", "t")
        self.assertTrue((means["click_rate"] > 0.04).all())
        self.assertNotIn("click_rate", info["features_used"])


class FieldTest(unittest.TestCase):
    def test_one_row_per_visit_on_one_scale_with_the_columns_a_view_needs(self):
        rng = np.random.default_rng(3)
        n = 400
        df, truth = desktop_visits(rng, n, [(1, 0.2, 40, 0.8, 1.2), (1, 0.01, 8, 0.2, 0.3)])
        X, _, _ = analyze.clustering_matrix(analyze.engineer_desktop_features(df), analyze.DESKTOP_ENGINEERED_FEATURES)
        start = 1_780_000_000_000 + np.arange(n) * 3_600_000
        reached = rng.random(n) < 0.2
        out = field.build(X, truth, df["scroll_depth_reached"].to_numpy(), reached, rng.choice(["google", "direct"], n), start)
        self.assertEqual(len(out["dots"]), n)
        self.assertTrue(all(0 <= v <= 1000 for row in out["dots"] for v in row[:2]))
        self.assertEqual(sorted({row[2] for row in out["dots"]}), [0, 1])
        self.assertEqual(sum(row[3] for row in out["dots"]), int(reached.sum()))
        self.assertTrue(all(0 <= row[4] <= 100 for row in out["dots"]))
        self.assertEqual(sorted(out["sources"]), ["direct", "google"])
        self.assertTrue(all(len(row) == 9 and row[7] == 0 and row[8] == 1 for row in out["dots"]))
        flagged = field.build(X, truth, df["scroll_depth_reached"].to_numpy(), reached, ["a"] * n, start, df["clicks"].to_numpy() > 0)
        self.assertEqual(sum(row[7] for row in flagged["dots"]), int((df["clicks"] > 0).sum()))
        self.assertEqual(out["weeks"]["n"], int((n - 1) * 3_600_000 // field.WEEK_MS) + 1)

    def test_big_pages_are_sampled_and_a_page_without_a_goal_has_no_outcome(self):
        rng = np.random.default_rng(4)
        n = 2500
        X = rng.normal(size=(n, 4))
        out = field.build(X, rng.integers(0, 3, n), rng.random(n), None, ["a"] * n, np.arange(n) * 1000 + 1_780_000_000_000)
        self.assertEqual(len(out["dots"]), field.MAX_DOTS)
        self.assertEqual(out["visits"], n)
        self.assertTrue(all(row[3] == -1 for row in out["dots"]))

    def test_rare_sources_share_one_row_and_a_tiny_page_has_none(self):
        rng = np.random.default_rng(5)
        n = 200
        sources = [f"site{i % 12}.example" for i in range(n)]
        out = field.build(rng.normal(size=(n, 3)), np.zeros(n, dtype=int), rng.random(n), None, sources, np.arange(n) + 1_780_000_000_000)
        self.assertEqual(len(out["sources"]), field.MAX_SOURCES + 1)
        self.assertEqual(out["sources"][-1], "Other")
        self.assertIsNone(field.build(rng.normal(size=(2, 3)), np.zeros(2, dtype=int), [0.1, 0.2], None, ["a", "b"], [1, 2]))


def daily_visits(rng, days=84, per_day=35, share=lambda d: 0.3, spikes=()):
    """Visits spread over days with a group-1 share and a behaviour value per day; spikes are (day, visits, value)."""
    day_ms = 24 * 60 * 60 * 1000
    now = 100 * group_shifts.WEEK_MS
    start, labels, values = [], [], []
    for d in range(days):
        n = int(rng.poisson(per_day))
        start += list(now - d * day_ms - rng.integers(0, day_ms, size=n))
        labels += list((rng.random(n) < share(d)).astype(int))
        values += list(rng.normal(2, 0.3, size=n))
    for d, n, value in spikes:
        start += list(now - d * day_ms - rng.integers(0, day_ms, size=n))
        labels += [0] * n
        values += list(rng.normal(value, 0.3, size=n))
    return now, np.array(start), np.array(labels), np.array(values).reshape(-1, 1)


class DayLevelShiftTest(unittest.TestCase):
    def test_days_that_swing_on_their_own_are_not_a_shift(self):
        claims = 0
        for seed in range(30):
            rng = np.random.default_rng(seed)
            swing = {d: float(np.clip(0.3 + rng.normal(0, 0.09), 0.05, 0.9)) for d in range(84)}
            now, start, labels, values = daily_visits(rng, share=lambda d: swing[d])
            found = group_shifts.shifts(start, labels, values, ["click_rate"], now)
            claims += any(g["event"] for g in found["groups"].values())
        self.assertLessEqual(claims, 3)

    def test_a_campaign_day_is_not_a_change_in_how_the_group_behaves(self):
        rng = np.random.default_rng(8)
        now, start, labels, values = daily_visits(rng, spikes=[(d, 250, 1.2) for d in (3, 9)])
        drift = group_shifts.shifts(start, labels, values, ["dwell_before_click"], now)["groups"]["0"]["drift"]
        self.assertEqual(drift, [])

    def test_a_steady_move_in_behaviour_still_shows(self):
        rng = np.random.default_rng(9)
        now, start, labels, values = daily_visits(rng)
        values[start > now - 28 * 24 * 60 * 60 * 1000] *= 0.6
        drift = group_shifts.shifts(start, labels, values, ["dwell_before_click"], now)["groups"]["0"]["drift"]
        self.assertEqual(drift[0]["feature"], "dwell_before_click")


class EarlyShiftTest(unittest.TestCase):
    def run_pages(self, step, per_day, runs=30):
        confirmed = early = 0
        for seed in range(runs):
            rng = np.random.default_rng(seed)
            swing = {d: float(np.clip((0.3 + step if d < 21 else 0.3) + rng.normal(0, 0.09), 0.05, 0.9)) for d in range(84)}
            now, start, labels, values = daily_visits(rng, per_day=per_day, share=lambda d: swing[d])
            groups = group_shifts.shifts(start, labels, values, ["click_rate"], now)["groups"].values()
            confirmed += any(g["event"] for g in groups)
            early += any(g["early"] and not g["event"] for g in groups)
        return confirmed, early

    def test_pages_with_nothing_changing_rarely_show_an_early_sign(self):
        _, early = self.run_pages(0.0, 35)
        self.assertLessEqual(early, 4)

    def test_a_change_too_thin_to_confirm_is_caught_as_an_early_sign(self):
        confirmed, early = self.run_pages(0.10, 10)
        self.assertGreaterEqual(early, 4)
        self.assertLess(confirmed, 20)

    def test_a_confirmed_change_is_not_also_an_early_sign(self):
        rng = np.random.default_rng(3)
        now, start, labels, values = daily_visits(rng, per_day=60, share=lambda d: 0.5 if d < 21 else 0.3)
        for g in group_shifts.shifts(start, labels, values, ["click_rate"], now)["groups"].values():
            self.assertFalse(g["event"] and g["early"])


if __name__ == "__main__":
    unittest.main()
