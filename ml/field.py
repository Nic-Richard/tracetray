"""One dot per visit for the Visitors screen: where each visit sits among the others, its group, whether it reached the
goal, how far down it got, where it came from and in which week. The groups are only one of the ways to arrange them,
so the dots exist whether or not any group held up."""
import numpy as np
from sklearn.decomposition import PCA

RANDOM_SEED = 42
MAX_DOTS = 1500
MAX_SOURCES = 7
WEEK_MS = 7 * 24 * 60 * 60 * 1000
SCALE = 1000


def build(X, labels, depth, reached, sources, start_ms, acted=None, scrolled=None):
    """Rows of [x, y, group, reached, depth, source, week, acted, scrolled] for up to MAX_DOTS visits, x and y in 0 to 1000 on one scale
    for both axes. `reached` is None without a goal; sources index into the returned list, the last being everything else."""
    X = np.asarray(X, dtype=float)
    n = len(X)
    if n < 3 or X.shape[1] < 2:
        return None
    pca = PCA(n_components=2, random_state=RANDOM_SEED).fit(X)
    P = pca.transform(X)
    low, high = np.percentile(P, 2, axis=0), np.percentile(P, 98, axis=0)
    half = float(max(high - low)) / 2 or 1.0
    Q = np.clip((P - (low + high) / 2) / half, -1.15, 1.15)
    xy = np.rint((Q + 1.15) / 2.3 * SCALE).astype(int)

    names = [str(s) for s in sources] if sources is not None else ["unknown"] * n
    counts = {}
    for name in names:
        counts[name] = counts.get(name, 0) + 1
    top = [name for name, _ in sorted(counts.items(), key=lambda item: -item[1])[:MAX_SOURCES]]
    other = len(top)
    source_index = np.array([top.index(name) if name in top else other for name in names])

    start_ms = np.asarray(start_ms, dtype=np.int64)
    first = int(start_ms.min())
    week = (start_ms - first) // WEEK_MS
    depth_pct = np.rint(np.clip(np.nan_to_num(np.asarray(depth, dtype=float)), 0, 1) * 100).astype(int)

    acted_flag = np.asarray(acted, dtype=bool) if acted is not None else np.zeros(n, dtype=bool)
    scrolled_flag = np.asarray(scrolled, dtype=bool) if scrolled is not None else np.ones(n, dtype=bool)
    rng = np.random.default_rng(RANDOM_SEED)
    picked = np.sort(rng.choice(n, size=MAX_DOTS, replace=False)) if n > MAX_DOTS else np.arange(n)
    rows = [[int(xy[i, 0]), int(xy[i, 1]), int(labels[i]), (int(reached[i]) if reached is not None else -1),
             int(depth_pct[i]), int(source_index[i]), int(week[i]), int(acted_flag[i]), int(scrolled_flag[i])] for i in picked]
    return {"dots": rows, "visits": n, "sources": top + (["Other"] if other < len(set(names)) else []),
            "weeks": {"from": first, "n": int(week.max()) + 1}, "explained": round(float(pca.explained_variance_ratio_.sum()), 3)}
