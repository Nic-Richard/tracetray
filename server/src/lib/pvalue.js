// Two-sided normal p-value (Abramowitz and Stegun 26.2.17).
function twoSided(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const tail = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return 2 * tail;
}

// Two-sided permutation test on the difference in means of two small samples, with a fixed seed so a result doesn't
// change on refresh. Samples here are daily rates, which don't follow a normal curve well at 14 days a side.
function permutationP(a, b, rounds = 4000) {
    const all = [...a, ...b];
    const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
    const observed = Math.abs(mean(b) - mean(a));
    let seed = 1;
    const random = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let extreme = 0;
    for (let round = 0; round < rounds; round++) {
        for (let i = all.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [all[i], all[j]] = [all[j], all[i]];
        }
        if (Math.abs(mean(all.slice(a.length)) - mean(all.slice(0, a.length))) >= observed - 1e-12) extreme++;
    }
    return (extreme + 1) / (rounds + 1);
}

module.exports = { twoSided, permutationP };
