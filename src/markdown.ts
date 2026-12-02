import { fmtMetric, grewInTypeWork, mb, METRIC_NAMES, notJudged, num, rangeNum, rangeTime, signedAbs, time } from "./format.js";
import { limitText } from "./thresholds.js";
import { spreadPct } from "./stats.js";
import type { Report } from "./types.js";

/* Markdown for pull-request comments. The first line is a stable marker, so
   the GitHub Action can find and update its own comment. */


/** PR-comment ready: summary table, top deltas, budget status. */
export function renderMarkdown(r: Report): string {
  const out: string[] = ["<!-- typescript-perf -->", "### typescript-perf"];
  if (r.comparison) {
    const c = r.comparison;
    const failed = c.failures.length > 0 || Boolean(r.budget && !r.budget.passed);
    out.push("", failed ? "**❌ Type-checking cost regression**" : grewInTypeWork(c) ? `**✅ ${c.thresholds?.length ? "Within limits" : "No limit set"}** (types or instantiations grew)` : "**✅ No regression**");
    const sha = (x?: string) => (x ? ` (${x.slice(0, 7)})` : "");
    const runs = c.base.runs === c.head.runs ? `${c.head.runs} run${c.head.runs === 1 ? "" : "s"} per side` : `${c.base.runs} and ${c.head.runs} runs`;
    out.push(
      "",
      c.source === "snapshots"
        ? `Snapshots \`${c.baseRef}\`${sha(c.baseSha)} → \`${c.headRef ?? "head"}\`${sha(c.headSha)}, TypeScript ${c.compiler.version}, ${runs}.`
        : `Compared with \`${c.baseRef}\` (${c.baseSha.slice(0, 7)}), TypeScript ${c.compiler.version}, ${c.runs} interleaved runs per side.`,
      "",
    );
    out.push("| Metric | Base | This PR | Change | Absolute | |", "|---|---:|---:|---:|---:|---|");
    for (const d of c.deltas) {
      const f = fmtMetric(d.metric);
      const name = d.metric === "memoryMB" ? "Memory (compiler)" : (METRIC_NAMES[d.metric] ?? d.metric);
      const status = d.delta === 0 ? "same" : notJudged(c, d) ? `${notJudged(c, d)}, not judged` : d.withinNoise ? "within noise" : d.delta > 0 ? "🔺 higher" : "✅ lower";
      out.push(`| ${name} | ${f(d.base.median)} | ${f(d.head.median)} | ${d.deltaPct > 0 ? "+" : ""}${d.deltaPct}% | ${signedAbs(d.metric, d.delta)} | ${status} |`);
    }
    if (c.thresholds?.length) {
      out.push("", "| Limit (`fail-on`) | Change | Allowed | Result |", "|---|---:|---:|---|");
      for (const t of c.thresholds) {
        const icon = t.status === "fail" ? "❌" : t.status === "skipped" ? "➖" : "✅";
        out.push(`| ${METRIC_NAMES[t.metric] ?? t.metric} | ${t.deltaPct > 0 ? "+" : ""}${t.deltaPct}% (${signedAbs(t.metric, t.delta)}) | ${limitText(t)} | ${icon} ${t.reason} |`);
      }
    }
    for (const w of c.warnings ?? []) out.push("", `> ${w}`);
    if (c.attribution?.length) {
      out.push("", "<details><summary>Where the instantiations changed</summary>", "", "| Declaration | Where | Change |", "|---|---|---:|");
      for (const a of c.attribution.slice(0, 10)) out.push(`| \`${a.name}\` | \`${a.line ? `${a.file}:${a.line}` : a.file}\` | ${a.delta > 0 ? "+" : ""}${num(a.delta)} |`);
      out.push("", "</details>");
    }
    if (c.failures.length) out.push("", ...c.failures.map((f) => `**Failed:** ${f}`));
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
    if (m.total.symbols) out.push(`| Symbols | ${num(m.total.symbols.median)} | ${rangeNum(m.total.symbols) || "1 run"} |`);
  }
  if (r.ts7) {
    const t = r.ts7;
    out.push("", `TypeScript ${t.from.compiler.version} vs ${t.to.compiler.version}, median of ${t.from.measurement.runs} run${t.from.measurement.runs === 1 ? "" : "s"} each.`, "");
    out.push("| Condition | Check time | Min | Max | Spread | Total time | Memory |", "|---|---:|---:|---:|---:|---:|---:|");
    const row = (label: string, check: { median: number; min: number; max: number; values: number[] }, total?: { median: number }, memory?: { median: number }, blocked = false) =>
      out.push(
        blocked
          ? `| ${label} | did not type-check | | | | | |`
          : `| ${label} | **${time(check.median)}** | ${time(check.min)} | ${time(check.max)} | ${spreadPct(check)}% | ${total ? time(total.median) : ""} | ${memory ? mb(memory.median) : ""} |`,
      );
    const m = (x: typeof t.from.measurement) => [x.total.checkTimeMs, x.total.totalTimeMs, x.total.memoryMB, x.warnings.length > 0] as const;
    row(`TypeScript ${t.from.compiler.version}`, ...m(t.from.measurement));
    row(`TypeScript ${t.to.compiler.version} (default)`, ...m(t.to.measurement));
    if (t.singleThreaded) row(`TypeScript ${t.to.compiler.version} single-threaded`, ...m(t.singleThreaded));
    for (const c of t.checkers ?? []) row(`TypeScript ${t.to.compiler.version} --checkers ${c.value}`, c.checkTimeMs, c.totalTimeMs);
    if (t.warnings?.length) out.push("", "> [!WARNING]", ...t.warnings.map((w) => `> - ${w.replace(/^Warning: (.)/, (_m: string, c: string) => c.toUpperCase())}`));
    const summary = t.summary.filter((s) => !t.warnings?.includes(s));
    out.push("", "**Summary**", "", ...summary.map((s) => `- ${s}`));
    if (t.config.removed.length) out.push("", "**tsconfig options TypeScript 7 rejects**", "", ...t.config.removed.map((o) => `- ${o}`));
    if (t.diagnostics.added.length) out.push("", "**New errors with TypeScript 7**", "", ...t.diagnostics.added.slice(0, 20).map((d) => `- \`${d.split("\n")[0]}\``));
  }
  if (r.findings?.length) {
    out.push("", "**Findings**", "");
    for (const f of r.findings) out.push(`- **${f.title}** (${f.verification.status}): ${f.evidence[0]}. [${f.id}](${f.docs})`);
  }
  out.push("", `<sub>typescript-perf ${r.tool.version} · [what these numbers mean](https://github.com/MartinFerret/typescript-perf#reading-the-numbers)</sub>`);
  return out.join("\n");
}
