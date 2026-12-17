import { countOf, analysisPeriod, analysisScope, deviceAnalysis, type AnalysisResult, type Device } from "@tracetray/shared";

export default function AnalysisScope({ result, device }: { result: AnalysisResult; device: Device }) {
  return (
    <details className="note analysis-scope">
      <summary>{countOf(deviceAnalysis(result, device)?.session_count || 0, `${device} visit`)} · {analysisPeriod(result, device)} · Scope and exclusions</summary>
      <p>{analysisScope(result, device)}</p>
    </details>
  );
}
