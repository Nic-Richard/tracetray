export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const ease = (f: number) => f * f * (3 - 2 * f);

export function tween(ms: number, frame: (f: number) => void, done?: () => void): () => void {
  const began = performance.now();
  let id = requestAnimationFrame(function step(now: number) {
    const f = Math.min(1, Math.max(0, now - began) / ms);
    frame(f);
    if (f < 1) id = requestAnimationFrame(step);
    else done?.();
  });
  return () => cancelAnimationFrame(id);
}
