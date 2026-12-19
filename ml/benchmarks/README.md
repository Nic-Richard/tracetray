# ML benchmarks

Run from `ml/` with `requirements.txt` installed and Node available:

```sh
python -m benchmarks --fast
python -m benchmarks --output benchmarks/results.json
```

The fast run is in CI: 400 visits per dataset and three seeds. The full run uses
800 visits and ten seeds. `--seeds` changes the number of seeds. The suite exits nonzero
if a required case fails, while still reporting all results.

For comparable local runs, set `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS` and
`MKL_NUM_THREADS` to `1`, as CI does. The saved report includes library versions.
It contains aggregate results only. No database, credentials, network, paid
API or saved analysis is involved.

## What is checked

| Case | Data and expected result |
| --- | --- |
| Three planted groups | Three separated patterns in click rate, cursor speed and scroll depth are recovered with adjusted Rand index at least 0.8. |
| No real groups | One noisy population, including scroll-only visits, returns no reliable groups. |
| Gradual behaviour | One smooth bounded range across correlated measures must not receive a clear-groups verdict. |
| Tracking, independent samples | Two independently generated samples from the same three-group population keep group identities, with no false new groups or wrong matches. |
| Tracking, overlapping samples | Two samples sharing half their visits keep group identities under the same checks. |
| Missing-value seeds | Change only the random fill seed, holding the visits and k-means seed fixed. Mean adjusted Rand index must be at least 0.8 and mean switched membership at most 10%. Also report switches specifically among visits with missing measures. |

Grouping cases use desktop measures. The claims about a page's goal (standings, patterns, before and after) are
checked by simulation in `server/tests`, which CI runs.
The tracking checks call the actual server `trackGroups` function through
`tracking.cjs`; they don't reimplement its matching rule in Python.

The membership-switch count aligns labels by the best one-to-one match, so
renumbering alone isn't counted as a switch. The full run uses five fill seeds
per dataset; the fast run uses two. Regression limits are practical checks for
large changes, not confidence levels or proof that groups are natural types.

## Problems found while rebuilding the checks

In the first fast run the smooth bounded range was called clear groups in all
three seeds. A Gaussian reference alone was too easy to beat. The clustering check
now compares against both Gaussian and bounded uniform clouds with the data's
covariance. The bounded reference corrected this case without changing the
local demo's three desktop and four mobile groups or their clear verdicts.
It doesn't rule out all possible false groups, such as curved continuous shapes.

An earlier three-persona fixture had overlapping measured behaviour. Letting
the model choose two groups gave mean ARI 0.5975 across three fast seeds;
forcing three gave 0.5228. That fixture remains in the report as
`overlapping_personas`, a diagnostic without a recovery assertion. The required
three-group recovery test uses distinct patterns that can be separated in the
recorded measures. Neither test establishes that visitor intentions are known.

Group names are measured too. Each dataset is clustered again from five random 80% samples (three in a fast run), the groups are named
with the server's naming code, and a resampled group is matched to the full fit's group by the planted group it
mostly holds. Among separated planted groups a group kept its name 74% of the time (150 comparisons); the misses
are the two similar groups swapping between neighbouring names such as "Click-happy scrollers" and "Fast clickers",
and a resample occasionally splitting one group in two. Overlapping personas, which settle on two groups, kept
their names 100% of the time (100 comparisons). Both are diagnostics with no pass mark. Production runs keep a
group's earlier name when the tracker matches it to a group from the previous run.

## Reading the report

`results.json` records observed false-finding and false-group rates, recovery
rates, tracking errors and membership changes across seeds. Zero observed
failures isn't a guarantee of zero failures on other distributions or real sites.
The overlapping-persona result stays visible even when all required cases pass.

Full run on Dec 19, 2026:

| Check | Observed result |
| --- | --- |
| Separated planted groups | ARI 1.0 in 10/10 datasets |
| No-group and gradual data | No reliable groups in 10/10 datasets each |
| Independent and overlapping tracking | 0 false new groups and 0 wrong matches out of 30 groups each |
| Same name after resampling | 74% of planted groups, 100% of overlapping-persona groups (diagnostic) |
| Changing the fill seed | Mean ARI 0.9502; mean switched share 1.26%, at most 1.87%; mean 5.48% among visits with missing measures |
| Overlapping personas | Mean ARI 0.6296 with the chosen count, 0.5295 when forced to three |
