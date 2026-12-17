export default function Sparkline({ values, width = 38, height = 16 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <span className="spark" />;
  const top = Math.max(1, ...values);
  return (
    <svg className="spark" width={width} height={height} aria-hidden="true">
      <polyline points={values.map((value, i) => `${(i / (values.length - 1)) * width},${height - 1 - (value / top) * (height - 2)}`).join(" ")} />
    </svg>
  );
}
