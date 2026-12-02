import { badge, bar, blue, bold, columns, cyan, dim, gray, green, link, magenta, padEnd, padStart, red, width, wrapText, yellow } from "./color.js";
import { solutionFor, exampleFor, type Example } from "./examples.js";
import { CHECK_NAMES, comparisonSubtitle, fmtMetric, grewInTypeWork, mb, METRIC_NAMES, notJudged, num, rangeNum, rangeTime, short, signed, signedAbs, time, where } from "./format.js";
import { fmtPct, spreadPct } from "./stats.js";
import type { BudgetReport, Comparison, Finding, Measurement, Report, Ts7Report, WhyItem, WhyReport } from "./types.js";

/* Terminal output. One structure everywhere:
     header (what was measured, on what) → numbers → problems, each as
     Problem / Evidence / Impact / Solution / Status / Docs → next steps.
   Readable without colors (NO_COLOR, CI logs): badges become [TEXT]. */

export interface TextOptions {
  /** `why --open`: the trace was kept. */
  open?: boolean;
}

const W = () => columns();
const LABEL = 12; // width of the "Problem", "Evidence"... column inside a card

/* ------------------------------------------------------------------ pieces */

function title(text: string, note = ""): string {
  const head = ` ${bold(text)}${note ? `  ${dim(note)}` : ""} `;
  return `${head}${dim("─".repeat(Math.max(3, W() - width(head) - 1)))}`;
}

function header(r: Report): string[] {
  const cmd = r.command === "analyze" ? "measure" : r.command;
  const e = r.environment;
  const out = [`${bold(cyan("◆ typescript-perf"))} ${dim(r.tool.version)}  ${dim("·")}  ${bold(cmd)}`];
  const m = r.measurement ?? r.budget?.measurement ?? r.comparison?.head ?? r.ts7?.from.measurement;
  const kv = (k: string, v: string) => `  ${dim(padEnd(k, 12))}${v}`;
  if (m) out.push(kv("Project", `${m.project}  ${dim(`(${m.mode === "build" ? "tsc -b, project references" : "tsc -p"})`)}`));
  if (r.why) out.push(kv("Project", r.why.project));
  const compiler = r.ts7 ? `${r.ts7.from.compiler.version} vs ${r.ts7.to.compiler.version}` : (m?.compiler ?? r.why?.compiler)?.version;
  if (compiler) out.push(kv("TypeScript", compiler + (m?.compiler.native ? dim("  (native)") : "")));
  if (m) out.push(kv("Runs", `${m.runs} measured${m.warmup ? ", after 1 warm-up run" : ""}${m.flags.length ? `  ${dim(m.flags.join(" "))}` : ""}`));
  out.push(kv("Machine", `${e.cpuModel} · ${e.cpus} CPUs · ${e.memoryGB} GB · Node ${e.node.replace(/^v/, "")}${e.ci ? " · CI" : ""}`));
  return out;
}

/** A card: a rounded box drawn on the left, content indented. */
function card(head: string, rows: [string, string[]][]): string[] {
  const out = wrapText(head, W() - 3, "   ").map((l, i) => (i === 0 ? `${dim("╭─")} ${l}` : `${dim("│")}${l}`));
  out.push(dim("│"));
  const inner = W() - 4 - LABEL;
  for (const [label, lines] of rows) {
    if (!lines.length) continue;
    lines.forEach((line, i) => {
      // Bullets wrap under their text, not under the bullet.
      const wrapped = line.startsWith("\u0000") ? [line.slice(1)] : wrapText(line, inner, line.startsWith("• ") ? "  " : "");
      wrapped.forEach((w, j) => out.push(`${dim("│")}  ${padEnd(i === 0 && j === 0 ? dim(label) : "", LABEL)}${w}`));
    });
    out.push(dim("│"));
  }
  out[out.length - 1] = dim("╰─");
  return out;
}

/** Code lines for a card (marked so they are not word-wrapped). */
function code(ex: Example): string[] {
  const lines = [`\u0000${dim(ex.file)}`];
  if (ex.lang === "sh") return [...lines, `\u0000${gray("$")} ${ex.after}`];
  if (ex.before) {
    for (const l of ex.before.split("\n")) lines.push(`\u0000${red("- " + l)}`);
    for (const l of ex.after.split("\n")) lines.push(`\u0000${green("+ " + l)}`);
    return lines;
  }
  // A config snippet: the changed keys are the innermost lines.
  const all = ex.after.split("\n");
  const depth = Math.max(...all.map((l) => l.match(/^ */)![0].length));
  for (const l of all) lines.push(`\u0000${l.match(/^ */)![0].length === depth ? green("+ " + l) : dim("  " + l)}`);
  return lines;
}

function severityBadge(s: Finding["severity"]): string {
  return s === "high" ? badge("HIGH", red) : s === "medium" ? badge("MEDIUM", yellow) : badge("LOW", blue);
}

function statusLine(f: Finding): string {
  const v = f.verification;
  if (v.status === "verified") {
    const runs = v.after?.checkTimeMs.values.length;
    return `${badge("VERIFIED", green)} ${v.method ? `${v.method}. ` : ""}Re-measured${runs ? ` over ${runs} runs` : ""}: every run faster than every baseline run, diagnostics byte-identical.`;
  }
  if (v.status === "rejected") return `${badge("REJECTED", red)} ${v.detail}.`;
  return `${badge("SUGGESTED", yellow)} ${v.detail}.`;
}

/** Before/after bars for a re-measured fix. */
function impact(f: Finding): string[] {
  const b = f.verification.before?.checkTimeMs;
  const a = f.verification.after?.checkTimeMs;
  if (!b || !a) return [];
  const size = Math.max(16, Math.min(32, W() - 50));
  const max = Math.max(b.median, a.median);
  const pct = b.median ? ((a.median - b.median) / b.median) * 100 : 0;
  return [
    `\u0000${padEnd(dim("as configured"), 15)}${bar(b.median, max, size, gray)}  ${padStart(time(b.median), 8)}`,
    `\u0000${padEnd(dim("with the fix"), 15)}${bar(a.median, max, size, green)}  ${padStart(time(a.median), 8)}  ${bold(green(signed(pct)))}`,
  ];
}

function findingCard(f: Finding, i: number): string[] {
  const head = `${bold(String(i + 1))} ${severityBadge(f.severity)} ${bold(f.title)}  ${dim(f.id)}`;
  return card(head, [
    ["Problem", [f.why]],
    ["Evidence", f.evidence.map((e) => `• ${e}`)],
    ["Impact", impact(f)],
    ["Solution", [f.fix, ...code(solutionFor(f))]],
    ["Status", [statusLine(f)]],
    ["Learn more", [link(f.docs), ...(f.lab ? [link(f.lab)] : [])]],
  ]);
}

function nextSteps(steps: string[]): string[] {
  if (!steps.length) return [];
  return ["", title("Next steps"), ...steps.map((s, i) => `  ${cyan(`${i + 1}.`)} ${s}`)];
}

/* ------------------------------------------------------------- measurement */

function measurementTable(m: Measurement): string[] {
  const t = m.total;
  const out = [`  ${padEnd("", 18)}${padStart(dim("median"), 12)}   ${padEnd(dim(`range over ${m.runs} run${m.runs > 1 ? "s" : ""}`), 26)}${dim("spread")}`];
  const row = (label: string, value: string, range: string, spread = "") =>
    out.push(`  ${padEnd(label, 18)}${padStart(bold(value), 12)}   ${padEnd(range === "identical" ? green(range) : dim(range), 26)}${dim(spread)}`);
  row("Check time", time(t.checkTimeMs.median), rangeTime(t.checkTimeMs), m.runs > 1 ? `±${Math.round(spreadPct(t.checkTimeMs) * 5) / 10}%` : "");
  if (t.totalTimeMs) row("Total time", time(t.totalTimeMs.median), rangeTime(t.totalTimeMs));
  if (t.memoryMB) row("Memory", mb(t.memoryMB.median), "", "compiler-reported");
  if (t.files) row("Files", num(t.files.median), rangeNum(t.files));
  if (t.types) row("Types", num(t.types.median), rangeNum(t.types));
  if (t.instantiations) row("Instantiations", num(t.instantiations.median), rangeNum(t.instantiations));
  if (t.symbols) row("Symbols", num(t.symbols.median), rangeNum(t.symbols));
  if (m.projects?.length) {
    out.push("", `  ${dim("Per project, in build order")}`);
    const max = Math.max(...m.projects.map((p) => p.checkTimeMs.median));
    for (const p of m.projects) {
      out.push(`  ${padEnd(p.project, Math.max(30, W() - 60))}${bar(p.checkTimeMs.median, max, 16)}  ${padStart(time(p.checkTimeMs.median), 8)}  ${dim(`${num(p.instantiations?.median)} inst.`)}`);
    }
  }
  const notes = [
    m.stability.counters === "identical" ? "counters identical across runs" : yellow(`counters vary up to ${fmtPct(m.stability.counterSpreadPct)} across runs`),
    m.compiler.major < 7 ? "this compiler reports times in 10 ms steps" : "",
    m.diagnostics.length ? `${m.diagnostics.length} compiler diagnostic${m.diagnostics.length > 1 ? "s" : ""}` : "",
  ].filter(Boolean);
  out.push("", ...wrapText(dim(notes.join(" · ")), W() - 4, "  ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  for (const w of m.warnings ?? []) out.push("", ...wrapText(`${badge("WARNING", yellow)} ${w}`, W() - 4, "  ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  return out;
}

function renderAnalyze(r: Report): string[] {
  const m = r.measurement!;
  const out = [...header(r), "", title("Measurement"), ...measurementTable(m)];
  const findings = r.findings;
  if (r.command === "snapshot") {
    const s = r.snapshot;
    const from = s?.sha ? `commit ${s.sha.slice(0, 7)}${s.ref ? ` (${s.ref})` : s.dirty ? ", with uncommitted changes" : ""}` : "the working tree";
    const decl = s?.declarations ? ` · ${num(s.declarations.length)} declarations recorded` : "";
    return [...out, "", `  ${dim(`Snapshot of ${from}${decl}. Compare two of them with`)} ${cyan("typescript-perf compare <base.json> <head.json>")}`];
  }
  if (!findings) return [...out, "", `  ${dim("Findings skipped (--no-findings).")}`];
  if (m.warnings.length && !findings.length) return [...out, "", `  ${dim("No findings: the numbers above do not describe a type-check.")}`];

  const verified = findings.filter((f) => f.verification.status === "verified");
  const suggested = findings.filter((f) => f.verification.status === "suggested");
  out.push("", title("Summary"));
  if (!findings.length) {
    out.push(`  ${green("✔")} No measured performance problem. Every check typescript-perf runs came back clean.`);
  } else {
    if (verified.length) {
      const best = verified.reduce((a, f) => (gain(f) > gain(a) ? f : a));
      out.push(`  ${green("✔")} ${bold(`${verified.length} verified fix${verified.length > 1 ? "es" : ""}`)}  ${dim("·")}  best: ${bold(green(`−${gain(best)}% check time`))} with ${best.id}`);
    }
    if (suggested.length) out.push(`  ${yellow("●")} ${bold(`${suggested.length} suggestion${suggested.length > 1 ? "s" : ""}`)}  ${dim("·  measured, but the fix needs a decision from you")}`);
    const rejected = findings.length - verified.length - suggested.length;
    if (rejected) out.push(`  ${red("✖")} ${bold(`${rejected} rejected`)}  ${dim("·  tried, and it would change your diagnostics")}`);
    if (verified.length > 1) out.push(`  ${dim("Each gain was measured on its own: they overlap and do not add up.")}`);
    out.push("", title("Findings", `${findings.length}`));
    findings.forEach((f, i) => out.push(...findingCard(f, i), ""));
    out.pop();
  }
  const fine = (r.checks ?? []).filter((c) => c.status === "passed");
  if (fine.length) {
    out.push("", title("Already fine", `${fine.length}`));
    for (const c of fine) {
      const detail = `${c.detail.charAt(0).toUpperCase()}${c.detail.slice(1)}`;
      out.push(...wrapText(dim(detail), W() - 26, "").map((l, i) => `  ${i === 0 ? green("✔") : " "} ${padEnd(i === 0 ? CHECK_NAMES[c.id] ?? c.id : "", 20)}${l}`));
    }
  }
  const steps: string[] = [];
  if (verified.length) steps.push(`Apply ${verified.map((f) => bold(f.id)).join(", ")}: verified on this project.`);
  if (suggested.length) steps.push(`Review ${suggested.map((f) => bold(f.id)).join(", ")}.`);
  steps.push(`${cyan("typescript-perf why")} to see which files, expressions and types the check time goes to.`);
  steps.push(`${cyan("typescript-perf budget --init")} to stop regressions in CI.`);
  steps.push(`${cyan("typescript-perf --html")} for the full report in your browser.`);
  return [...out, ...nextSteps(steps)];
}

const gain = (f: Finding) => {
  const b = f.verification.before?.checkTimeMs.median ?? 0;
  const a = f.verification.after?.checkTimeMs.median ?? 0;
  return b ? Math.round(((b - a) / b) * 100) : 0;
};

/* --------------------------------------------------------------------- why */

function patternCard(p: WhyItem, i: number): string[] {
  const head = `${bold(String(i + 1))} ${badge("PROVEN", magenta)} ${bold(p.what)}  ${dim(p.pattern ?? "")}`;
  return card(head, [
    ["Where", p.where ? [cyan(where(p.where.file, p.where.line, p.where.column))] : []],
    ["Evidence", p.evidence.map((e) => `• ${e}`)],
    ["Problem", p.why ? [p.why] : []],
    ["Solution", [...(p.fix ? [p.fix] : []), ...(p.pattern ? code(exampleFor(p.pattern)) : [])]],
    ["Learn more", p.docs ? [link(p.docs)] : []],
  ]);
}

function renderWhy(r: Report, o: TextOptions): string[] {
  const w = r.why!;
  const out = [...header(r), ""];
  const total = w.totalCheckMs || 1;
  const size = 18;
  out.push(title("Where the check time goes", `${time(w.totalCheckMs)} in the trace${w.checkers > 1 ? `, summed over ${w.checkers} parallel checkers` : ""}`));
  const maxFile = Math.max(...w.topFiles.slice(0, 10).map((f) => f.checkMs), 1);
  for (const f of w.topFiles.slice(0, 10)) {
    const own = !/node_modules/.test(f.file);
    const name = short(f.file);
    out.push(`  ${padStart(time(f.checkMs), 8)}  ${padStart(dim(`${Math.round((f.checkMs / total) * 1000) / 10}%`), 6)}  ${bar(f.checkMs, maxFile, size, own ? cyan : gray)}  ${own ? name : dim(name)}`);
  }
  if (w.topExpressions.length) {
    out.push("", title("Slowest expressions"));
    for (const e of w.topExpressions.slice(0, 8)) out.push(`  ${padStart(time(e.checkMs), 8)}  ${cyan(where(short(e.file), e.line, e.column))}  ${dim(e.kind)}`);
  }
  if (w.instantiationHotSpots.length) {
    out.push("", title("Types created per declaration", "where the type-level work happens"));
    const max = w.instantiationHotSpots[0]?.count ?? 1;
    for (const h of w.instantiationHotSpots.slice(0, 10)) {
      const own = !/node_modules/.test(h.file);
      const per = h.perChecker && Object.keys(h.perChecker).length > 1 ? dim(`  (${Object.values(h.perChecker).map((n) => num(n)).join(" / ")} per checker)`) : "";
      out.push(`  ${padStart(num(h.count), 9)}  ${bar(h.count, max, 12, own ? magenta : gray)}  ${bold(h.name)}  ${dim(where(short(h.file), h.line))}${per}`);
    }
  }
  if (w.duplicates.length) {
    out.push("", title("Duplicate packages"));
    for (const d of w.duplicates) out.push(`  ${bold(d.name)}  ${dim(d.instances.map((i) => `${i.version ?? "?"} at ${i.path}`).join(", "))}`);
  }
  out.push("", title("Proven costly patterns", `${w.patterns.length}`));
  if (!w.patterns.length) {
    out.push(`  ${green("✔")} None. typescript-perf reports a pattern only when the trace shows its cost (time or types created).`);
  } else {
    w.patterns.forEach((p, i) => out.push(...patternCard(p, i), ""));
    out.pop();
  }
  const steps = [
    o.open
      ? `Open ${link("https://ui.perfetto.dev")} and drop ${cyan(w.perfetto.file)} on it to explore the trace.`
      : `${cyan("typescript-perf why --open")} keeps the trace so you can explore it in Perfetto.`,
    `${cyan("typescript-perf why --html")} for this analysis as a page in your browser.`,
  ];
  return [...out, ...nextSteps(steps)];
}

/* ----------------------------------------------------------------- compare */

function renderCompare(r: Report): string[] {
  const c = r.comparison!;
  const out = [...header(r), ""];
  const snapshots = c.source === "snapshots";
  out.push(title("Comparison", comparisonSubtitle(c)));
  for (const w of c.warnings ?? []) out.push(...wrapText(`${yellow("!")} ${w}`, W() - 2, "  ").map((l) => `  ${l}`));
  if (c.warnings?.length) out.push("");
  out.push(`  ${padEnd("", 16)}${padStart(dim("base"), 12)}${padStart(dim(snapshots ? "head" : "this tree"), 12)}${padStart(dim("change"), 10)}${padStart(dim("absolute"), 12)}   ${padEnd(dim(snapshots ? "noise (base / head)" : "noise (base / tree)"), 22)}${dim("verdict")}`);
  for (const d of c.deltas) {
    const f = fmtMetric(d.metric);
    const verdict = d.delta === 0 ? dim("same") : notJudged(c, d) ? dim(`${notJudged(c, d)}, not judged`) : d.withinNoise ? dim("within noise") : d.delta > 0 ? red("▲ higher") : green("▼ lower");
    const noise = d.noise.base || d.noise.head ? `${f(d.noise.base)} / ${f(d.noise.head)}` : "0 / 0";
    const quiet = d.withinNoise || d.delta === 0 || Boolean(notJudged(c, d));
    out.push(`  ${padEnd(METRIC_NAMES[d.metric] ?? d.metric, 16)}${padStart(f(d.base.median), 12)}${padStart(bold(f(d.head.median)), 12)}${padStart(quiet ? dim(signed(d.deltaPct)) : bold(signed(d.deltaPct)), 10)}${padStart(dim(signedAbs(d.metric, d.delta)), 12)}   ${padEnd(dim(noise), 22)}${verdict}`);
  }
  out.push("", `  ${dim("A change counts only when it is larger than the run-to-run spread of both sides.")}`);
  if (c.attribution?.length) {
    out.push("", title("Where the type-level work changed", "types created per declaration"));
    const max = Math.max(...c.attribution.map((a) => Math.abs(a.delta)));
    for (const a of c.attribution.slice(0, 10)) {
      out.push(`  ${padStart((a.delta > 0 ? "+" : "−") + num(Math.abs(a.delta)), 9)}  ${bar(Math.abs(a.delta), max, 12, a.delta > 0 ? red : green)}  ${bold(a.name)}  ${dim(where(a.file, a.line))}`);
    }
  }
  if (c.thresholds?.length) {
    out.push("", title("Limits", "--fail-on"));
    for (const t of c.thresholds) {
      const mark = t.status === "fail" ? red("✖") : t.status === "skipped" ? yellow("–") : green("✔");
      out.push(...wrapText(`${mark} ${t.message}`, W() - 2, "  ").map((l) => `  ${l}`));
    }
  }
  out.push("", title("Result"));
  if (c.failures.length) for (const f of c.failures) out.push(...wrapText(`${badge("FAIL", red)} ${f}`, W() - 2, "  ").map((l) => `  ${l}`));
  else out.push(`  ${badge("PASS", green)} ${
    c.source === "snapshots"
      ? grewInTypeWork(c) ? (c.thresholds?.length ? "Types or instantiations grew, without crossing a --fail-on limit." : "Types or instantiations grew. No --fail-on limit was given.") : "No growth in types or instantiations."
      : c.deltas.some((d) => !d.withinNoise && d.delta > 0) ? "Some metrics grew, below your --fail-on limits." : "No growth outside the noise."
  }`);
  if (r.budget) out.push("", ...budgetTable(r.budget));
  return out;
}

/* ------------------------------------------------------------------ budget */

function budgetTable(b: BudgetReport): string[] {
  const out = [title("Budget", b.configPath.split(/[\\/]/).pop() ?? "")];
  out.push(`  ${padEnd("", 16)}${padStart(dim("actual"), 12)}${padStart(dim("budget"), 12)}   ${padEnd(dim("used"), 30)}`);
  for (const x of b.results) {
    const f = fmtMetric(x.metric);
    const used = x.max ? (x.actual / x.max) * 100 : 0;
    const color = x.status === "fail" ? red : used > 90 ? yellow : green;
    out.push(`  ${padEnd(METRIC_NAMES[x.metric] ?? x.metric, 16)}${padStart(bold(f(x.actual)), 12)}${padStart(f(x.max), 12)}   ${bar(Math.min(used, 100), 100, 20, color)} ${padStart(`${Math.round(used)}%`, 5)}  ${x.status === "pass" ? green("✔") : red("✖")}${x.tolerancePct ? dim(`  +${x.tolerancePct}% tolerance`) : ""}`);
  }
  out.push("", b.passed ? `  ${badge("PASS", green)} Within budget.` : `  ${badge("FAIL", red)} ${b.results.filter((x) => x.status === "fail").map((x) => x.message).join("; ")}.`);
  return out;
}

function renderBudget(r: Report): string[] {
  return [...header(r), "", ...budgetTable(r.budget!)];
}

/* --------------------------------------------------------------------- ts7 */

function renderTs7(r: Report): string[] {
  const t = r.ts7!;
  const out = [...header(r), ""];
  const base = t.from.measurement.total.checkTimeMs.median;
  const rows: [string, Measurement | undefined, number | undefined][] = [
    [`TypeScript ${t.from.compiler.version}`, t.from.measurement, undefined],
    [`TypeScript ${t.to.compiler.version}`, t.to.measurement, undefined],
    ["  single-threaded", t.singleThreaded, undefined],
    ...(t.checkers ?? []).map((c): [string, Measurement | undefined, number | undefined] => [`  --checkers ${c.value}`, undefined, c.checkTimeMs.median]),
  ];
  const max = Math.max(base, ...rows.map(([, m, v]) => m?.total.checkTimeMs.median ?? v ?? 0));
  out.push(title("Check time", `median of ${t.from.measurement.runs} runs each`));
  for (const [label, m, v] of rows) {
    if (!m && v === undefined) continue;
    if (m?.warnings.length) {
      out.push(`  ${padEnd(label, 22)}${yellow("did not type-check (tsconfig errors)")}`);
      continue;
    }
    const value = m?.total.checkTimeMs.median ?? v!;
    const speed = value > 0 && label !== `TypeScript ${t.from.compiler.version}` && !t.from.measurement.warnings.length ? bold(green(`${Math.round((base / value) * 10) / 10}×`)) : "";
    out.push(`  ${padEnd(label, 22)}${bar(value, max, 28, label.startsWith("TypeScript 7") || label.startsWith("  ") ? cyan : gray)}  ${padStart(time(value), 9)}  ${speed}`);
  }
  if (t.config.removed.length) {
    out.push("", title("tsconfig options TypeScript 7 rejects", "fix these before switching"));
    for (const o of t.config.removed) out.push(...wrapText(`${red("✖")} ${o}`, W() - 4, "    ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  }
  if (t.config.deprecated.length) {
    out.push("", title(`Deprecated in TypeScript ${t.from.compiler.version}`));
    for (const o of t.config.deprecated) out.push(...wrapText(`${yellow("▲")} ${o}`, W() - 4, "    ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  }
  if (t.diagnostics.added.length || t.diagnostics.removed.length) {
    out.push("", title("Diagnostics that differ"));
    for (const d of t.diagnostics.added.slice(0, 10)) out.push(`  ${red("+")} ${d.split("\n")[0]}`);
    for (const d of t.diagnostics.removed.slice(0, 10)) out.push(`  ${green("−")} ${d.split("\n")[0]}`);
  }
  for (const w of t.warnings ?? []) out.push("", ...wrapText(`${badge("WARNING", yellow)} ${w.replace(/^Warning: (.)/, (_m: string, c: string) => c.toUpperCase())}`, W() - 4, "    ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  out.push("", title("Summary"));
  for (const s of t.summary.filter((x) => !(t.warnings ?? []).includes(x))) out.push(...wrapText(`${cyan("•")} ${s}`, W() - 4, "    ").map((l, i) => (i === 0 ? `  ${l}` : l)));
  return out;
}

/* ------------------------------------------------------------------- entry */

/** The terminal rendering of any report. */
export function renderText(r: Report, o: TextOptions = {}): string {
  const lines =
    r.command === "why" ? renderWhy(r, o)
    : r.command === "compare" ? renderCompare(r)
    : r.command === "ts7" ? renderTs7(r)
    : r.command === "budget" && r.budget ? renderBudget(r)
    : renderAnalyze(r);
  return ["", ...lines, ""].join("\n");
}

export { renderMarkdown } from "./markdown.js";
export type { Comparison, Ts7Report, WhyReport };
