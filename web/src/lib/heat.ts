// Square root, so smaller pages still get different colours next to one huge page.
export function heatColor(value: number, max: number): string {
  const t = max > 0 && value > 0 ? Math.min(1, Math.sqrt(value / max)) : 0;
  return `color-mix(in oklab, var(--heat-hot) ${Math.round(t * 100)}%, var(--heat-cool))`;
}
