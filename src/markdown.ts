import { mb, num, rangeNum, rangeTime, time } from "./format.js";
import type { Report } from "./types.js";

/* Markdown for pull-request comments. The first line is a stable marker, so
   the GitHub Action can find and update its own comment. */


/** PR-comment ready: summary table, top deltas, budget status. */
export function renderMarkdown(r: Report): string {
  const out: string[] = ["<!-- typescript-perf -->", "### typescript-perf"];
  if (r.comparison) {
    const c = r.comparison;
    out.push("", `Compared with \`${c.baseRef}\` (${c.baseSha.slice(0, 7)}), TypeScript ${c.compiler.version}, ${c.runs} interleaved runs per side.`, "");
    out.push("| Metric | Base | This PR | Change | |", "|---|---:|---:|---:|---|");
    const names: Record<string, string> = { checkTimeMs: "Check time", totalTimeMs: "Total time", memoryMB: "Memory (compiler)", types: "Types", instantiations: "Instantiations", files: "Files" };
    for (const d of c.deltas) {
      const f = d.metric.endsWith("Ms") ? time : d.metric === "memoryMB" ? mb : num;
      const status = d.withinNoise ? "within noise" : d.delta > 0 ? "🔺 worse" : d.delta < 0 ? "✅ better" : "same";
      out.push(`| ${names[d.metric] ?? d.metric} | ${f(d.base.median)} | ${f(d.head.median)} | ${d.deltaPct > 0 ? "+" : ""}${d.deltaPct}% | ${status} |`);
    }
    if (c.attribution?.length) {
      out.push("", "<details><summary>Where the instantiations changed</summary>", "", "| Declaration | Where | Change |", "|---|---|---:|");
      for (const a of c.attribution.slice(0, 10)) out.push(`| \`${a.name}\` | \`${a.line ? `${a.file}:${a.line}` : a.file}\` | ${a.delta > 0 ? "+" : ""}${num(a.delta)} |`);
      out.push("", "</details>");
    }
    if (c.failures.length) out.push("", `**Failed:** ${c.failures.join("; ")}`);
  }
  if (r.budget) {
    const b = r.budget;
    out.push("", `**Budget** (${b.configPath.split(/[\\/]/).pop()}): ${b.passed ? "✅ respected" : "❌ exceeded"}`, "");
    out.push("| Metric | Actual | Budget | Status |", "|---|---:|---:|---|");
    for (const x of b.results) {
      const f = x.metric === "checkTimeMs" ? time : x.metric === "memoryMB" ? mb : num;
      out.push(`| ${x.metric} | ${f(x.actual)} | ${f(x.max)}${x.tolerancePct ? ` (+${x.tolerancePct}%)` : ""} | ${x.status === "pass" ? "✅" : "❌"} |`);
    }
  }
  if (r.measurement && !r.comparison) {
    const m = r.measurement;
    out.push("", `TypeScript ${m.compiler.version}, ${m.runs} runs.`, "", "| Metric | Median | Range |", "|---|---:|---|");
    out.push(`| Check time | ${time(m.total.checkTimeMs.median)} | ${rangeTime(m.total.checkTimeMs) || "1 run"} |`);
    if (m.total.memoryMB) out.push(`| Memory (compiler) | ${mb(m.total.memoryMB.median)} | |`);
    if (m.total.types) out.push(`| Types | ${num(m.total.types.median)} | ${rangeNum(m.total.types) || "1 run"} |`);
    if (m.total.instantiations) out.push(`| Instantiations | ${num(m.total.instantiations.median)} | ${rangeNum(m.total.instantiations) || "1 run"} |`);
  }
  if (r.findings?.length) {
    out.push("", "**Findings**", "");
    for (const f of r.findings) out.push(`- **${f.title}** (${f.verification.status}): ${f.evidence[0]}. [${f.id}](${f.docs})`);
  }
  out.push("", `<sub>typescript-perf ${r.tool.version} · [what these numbers mean](https://github.com/MartinFerret/typescript-perf#reading-the-numbers)</sub>`);
  return out.join("\n");
}
