// The numbers a chart draws, for anyone who would rather read or copy them.
export default function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return null;
  return (
    <details className="chart-table">
      <summary>Show as a table</summary>
      <div className="table-scroll">
        <table>
          <caption className="sr-only">{caption}</caption>
          <thead><tr>{head.map((h, i) => <th key={h} className={i ? "right" : ""}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} className={i ? "right num" : ""}>{typeof cell === "number" ? cell.toLocaleString() : cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}
