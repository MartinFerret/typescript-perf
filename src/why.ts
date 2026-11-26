import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { docsUrl, LAB_EXPERIMENTS, labUrl } from "./constants.js";
import { isSolution, showConfig, type EffectiveConfig } from "./detect.js";
import { barrelGroups, duplicatePackages, explainFiles, lineCount } from "./explain.js";
import type { ExplainedFile } from "./parse.js";
import { round } from "./stats.js";
import { compilerFailure } from "./runner.js";
import {
  declarationText,
  duplicateFromAnalyzeTrace,
  generateTrace,
  incompleteTrace,
  runAnalyzeTrace,
  summarizeTrace,
  summarizeTypes,
  traceFiles,
  type AnalyzeTraceResult,
  type TraceSummary,
  type TypesSummary,
} from "./trace.js";
import type { CompilerInfo, InstantiationHotSpot, WhyItem, WhyReport } from "./types.js";

export interface TraceBundle {
  dir: string;
  summary: TraceSummary;
  types: TypesSummary;
  analyze: AnalyzeTraceResult;
  explain: ExplainedFile[];
  dispose: () => void;
}

/** One traced compile, streamed and summarized. The trace directory is kept until dispose(). */
export async function traceProject(o: {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  config?: EffectiveConfig;
  explain?: ExplainedFile[];
  onProgress?: (m: string) => void;
}): Promise<TraceBundle> {
  const config = o.config ?? (await showConfig(o.compiler, o.cwd, o.project));
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-trace-"));
  o.onProgress?.("generating a trace");
  const res = await generateTrace({ compiler: o.compiler, cwd: o.cwd, project: o.project, config, dir, build: isSolution(config) });
  const files = traceFiles(dir);
  const incomplete = incompleteTrace(files, res);
  if (incomplete) {
    rmSync(dir, { recursive: true, force: true });
    throw compilerFailure(incomplete, res);
  }
  o.onProgress?.("reading the trace");
  const summary = await summarizeTrace(files.tracePaths, o.cwd);
  o.onProgress?.("reading the types");
  const types = await summarizeTypes(files.typeSources, o.cwd);
  o.onProgress?.("running analyze-trace");
  const analyze = await runAnalyzeTrace(dir, o.cwd);
  const explain = o.explain ?? (isSolution(config) ? [] : await explainFiles(o.compiler, o.cwd, o.project, config));
  return { dir, summary, types, analyze, explain, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Line of a declaration: trace positions are 0-based with leading trivia on TS 5/6, 1-based on TS 7. */
function locate(h: { name: string; file: string; line: number }, cwd: string): number {
  const text = declarationText(h.file, Math.max(0, h.line - 1), cwd, 60);
  if (!text) return h.line;
  const lines = text.split("\n");
  const re = new RegExp(`\\b(type|interface|class|function|const|let|var|enum|namespace)\\s+${h.name.replace(/[$]/g, "\\$")}\\b`);
  const idx = lines.findIndex((l) => re.test(l));
  return idx === -1 ? h.line : Math.max(0, h.line - 1) + idx + 1;
}

const ms = (n: number) => (n >= 1000 ? `${round(n / 1000, 2)} s` : `${round(n, 1)} ms`);

/** Hot spots that resolve to the same declaration (e.g. `interface X` and `declare var X`) are one entry. */
function mergeHotSpots(hs: InstantiationHotSpot[]): InstantiationHotSpot[] {
  const by = new Map<string, InstantiationHotSpot>();
  for (const h of hs) {
    const k = `${h.name}\u0000${h.file}\u0000${h.line}`;
    const e = by.get(k);
    if (!e) {
      by.set(k, { ...h, perChecker: h.perChecker ? { ...h.perChecker } : undefined });
      continue;
    }
    e.count += h.count;
    if (h.perChecker) {
      e.perChecker ??= {};
      for (const [c, n] of Object.entries(h.perChecker)) e.perChecker[c] = (e.perChecker[c] ?? 0) + n;
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

/** Files (as displayed in the trace) whose source imports the given module. */
function importers(target: string, files: string[], cwd: string): string[] {
  const base = path.basename(target).replace(/\.(d\.)?[cm]?[jt]sx?$/, "");
  const re = new RegExp(`from\\s+["'][^"']*\\b${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\.[cm]?[jt]sx?)?["']`);
  const out: string[] = [];
  for (const f of files) {
    if (f === target || /node_modules/.test(f)) continue;
    try {
      if (re.test(readFileSync(path.resolve(cwd, f), "utf8"))) out.push(f);
    } catch {
      /* not readable */
    }
  }
  return out;
}

/** The declaration's own text, from its located line. */
function bodyOf(h: { file: string; line: number }, cwd: string): string {
  return declarationText(h.file, Math.max(0, h.line - 1), cwd, 30) ?? "";
}

/** Recognise the patterns the trace proves to be costly. Nothing here is a guess from type size alone. */
function patterns(b: TraceBundle, cwd: string, located: InstantiationHotSpot[]): WhyItem[] {
  const items: WhyItem[] = [];
  const totalTypes = b.types.totalTypes || 1;

  // 1. Mapped types with `as` key remapping (Lab #001). Evidence: the source has the
  // `as` clause, the trace shows the checker creating many types from it, and the
  // files that import its module take a measurable share of the check time.
  const AS_REMAP = /\[\s*\w+\s+in\s+[^\]]*?\bas\b/;
  const candidates = new Map<string, { name: string; file: string; line: number; types: number; indexed: number }>();
  for (const h of located) {
    if (h.count < 100 || /node_modules/.test(h.file)) continue;
    candidates.set(`${h.name}\u0000${h.file}`, { name: h.name, file: h.file, line: h.line, types: h.count, indexed: 0 });
  }
  for (const [k, count] of b.types.indexedAccessByDecl) {
    const [name, file, line] = k.split("\u0000");
    if (/node_modules/.test(file)) continue;
    const c = candidates.get(`${name}\u0000${file}`) ?? { name, file, line: locate({ name, file, line: Number(line) }, cwd), types: 0, indexed: 0 };
    c.indexed += count;
    candidates.set(`${name}\u0000${file}`, c);
  }
  const total = b.summary.totalCheckMs || 1;
  for (const c of candidates.values()) {
    if (c.types < 100 && c.indexed < 20) continue;
    if (!AS_REMAP.test(bodyOf(c, cwd))) continue;
    const users = importers(c.file, b.summary.fileTimes.map((f) => f.file), cwd);
    const userMs = users.reduce((a, u) => a + (b.summary.fileTimes.find((f) => f.file === u)?.checkMs ?? 0), 0);
    if (userMs < 20 || userMs / total < 0.1) continue;
    const item: WhyItem = {
      kind: "pattern",
      pattern: "mapped-type-as-remap",
      what: `Mapped type ${c.name} remaps its keys with \`as\`, and the files that use it take ${round((userMs / total) * 100)}% of the check time`,
      where: { file: c.file, line: c.line },
      evidence: [
        ...(c.types ? [`${c.types.toLocaleString("en-US")} types created from ${c.name} (trace types)`] : []),
        ...(c.indexed >= 20 ? [`${c.indexed} indexed-access types on ${c.name} (trace types)`] : []),
        `${ms(userMs)} checking ${users.slice(0, 3).join(", ")}${users.length > 3 ? `, and ${users.length - 3} more` : ""}, which import ${c.file} (trace)`,
      ],
      why: `To resolve ${c.name}[E] through an \`as\` clause, the checker has to map each event name back to its source key, at every call site.`,
      fix: "Infer the key from a generic type parameter and build the event name from it, instead of indexing the remapped mapped type (see the example)",
      docs: docsUrl("mapped-type-as-remap"),
    };
    if (LAB_EXPERIMENTS["mapped-type-as-remap"]) item.evidence.push(`Measured in the Lab: ${labUrl(LAB_EXPERIMENTS["mapped-type-as-remap"]!)}`);
    items.push(item);
  }

  // Depth-limit events attributed to declarations (through their type ids).
  const depthByDecl = new Map<string, number>();
  for (const [k, n] of b.summary.depthLimitByType) {
    const [checker, id] = k.split(":").map(Number);
    const d = b.types.declOf(checker, id);
    if (!d) continue;
    const dk = `${d.name}\u0000${d.file}`;
    depthByDecl.set(dk, (depthByDecl.get(dk) ?? 0) + n);
  }

  // 2. Deep recursive conditional types: a conditional type that refers to itself, with many instantiations.
  for (const h of located.slice(0, 30)) {
    if (h.count < 200 || /node_modules[\\/]|lib\.[\w.]+\.d\.ts$/.test(h.file)) continue;
    // A count alone is not evidence of cost: require a real share of all types, or depth-limit hits.
    const depth = depthByDecl.get(`${h.name}\u0000${h.file}`) ?? 0;
    if (h.count / totalTypes < 0.05 && depth === 0) continue;
    const body = bodyOf(h, cwd);
    const own = body.split("\n").slice(0, 25).join("\n");
    const selfRef = (own.match(new RegExp(`\\b${h.name.replace(/[$]/g, "\\$")}\\b`, "g")) ?? []).length >= 2;
    if (!selfRef || !/\bextends\b[\s\S]*?\?/.test(own)) continue;
    items.push({
      kind: "pattern",
      pattern: "recursive-conditional",
      what: `Recursive conditional type ${h.name} is instantiated ${h.count.toLocaleString("en-US")} times`,
      where: { file: h.file, line: h.line },
      evidence: [
        `${h.count.toLocaleString("en-US")} types created from ${h.name} (trace types), ${round((h.count / totalTypes) * 100, 1)}% of all types`,
        ...(depth ? [`${depth} depth-limit event${depth > 1 ? "s" : ""} on its types: the checker hit its recursion limit (trace)`] : []),
      ],
      why: "Each level of a recursive conditional type is a new instantiation, and the checker re-evaluates the whole chain for every distinct input.",
      fix: "Bound the recursion (tail-recursive form with an accumulator, or a depth counter), or cache intermediate results in named aliases",
      docs: docsUrl("recursive-conditional"),
    });
  }

  // 3. Heavy unions (template literal products) that relation checks spend time on.
  for (const [k, u] of b.types.bigUnions) {
    const relMs = b.summary.relationMsByType.get(k) ?? 0;
    if (relMs < 20 || !u.decl) continue;
    items.push({
      kind: "pattern",
      pattern: "template-literal-union",
      what: `Union ${u.decl.name} has ${u.members.toLocaleString("en-US")} members and relation checks spend ${ms(relMs)} on it`,
      where: { file: u.decl.file, line: locate(u.decl, cwd) },
      evidence: [`${u.members.toLocaleString("en-US")} members (trace types)`, `${ms(relMs)} in type relation events involving it (trace)`],
      why: "Comparing against a large union, often built from template literal products, can mean checking each member.",
      fix: "Keep the union smaller (accept `string` with a branded type or a runtime check), or avoid relating it to other large unions",
      docs: docsUrl("template-literal-union"),
    });
  }

  // 4. Expensive variance computation.
  const varianceByDecl = new Map<string, { name: string; file: string; line: number; ms: number }>();
  for (const [k, t] of b.summary.variance) {
    const [checker, id] = k.split(":").map(Number);
    const d = b.types.declOf(checker, id);
    if (!d) continue;
    const dk = `${d.name}\u0000${d.file}\u0000${d.line}`;
    const e = varianceByDecl.get(dk) ?? { name: d.name, file: d.file, line: d.line, ms: 0 };
    e.ms += t;
    varianceByDecl.set(dk, e);
  }
  for (const v of [...varianceByDecl.values()].sort((a, b) => b.ms - a.ms)) {
    // Own time only (nested variance computations are not counted twice), and a real share of the check.
    if (v.ms < 25 || v.ms / (b.summary.totalCheckMs || 1) < 0.01) break;
    items.push({
      kind: "pattern",
      pattern: "variance",
      what: `Computing the variance of ${v.name} takes ${ms(v.ms)}`,
      where: { file: v.file, line: locate(v, cwd) },
      evidence: [`${ms(v.ms)} in getVariancesWorker events for ${v.name} (trace)`],
      why: "To compare Foo<A> with Foo<B>, the checker first works out how Foo uses its type parameters, by comparing marker instantiations of the whole type.",
      fix: "Consider variance annotations (`in` / `out`) on its type parameters. Warning: the compiler only partly validates them (method parameters are bivariant), so a wrong annotation can hide real errors. typescript-perf never applies them",
      docs: docsUrl("variance"),
    });
  }

  // 5. Barrel re-exports that bring files into the program.
  const timeOf = new Map(b.summary.fileTimes.map((t) => [t.file, t.checkMs]));
  for (const g of barrelGroups(b.explain, cwd)) {
    const t = g.files.reduce((a, f) => a + (timeOf.get(f) ?? 0), 0);
    if (g.files.length < 5 || t < 20) continue;
    items.push({
      kind: "pattern",
      pattern: "barrel-reexports",
      what: `${g.barrel} brings ${g.files.length} files into the program`,
      where: { file: g.barrel },
      evidence: [`${g.files.length} files (${g.files.reduce((a, f) => a + lineCount(f, cwd), 0).toLocaleString("en-US")} lines) are only imported by this barrel (--explainFiles)`, `${ms(t)} spent checking them (trace)`],
      why: "Every module a barrel re-exports is loaded and checked, even when the importer uses one export.",
      fix: "Import from the modules directly, or split the barrel by entry point",
      docs: docsUrl("barrel-reexports"),
    });
  }
  // The 5 strongest of each kind: a list of 40 variance hints is noise, not a diagnosis.
  const perKind = new Map<string, number>();
  return items.filter((i) => {
    const n = (perKind.get(i.pattern ?? "") ?? 0) + 1;
    perKind.set(i.pattern ?? "", n);
    return n <= 5;
  });
}

export async function why(o: {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  keepTrace?: boolean;
  bundle?: TraceBundle;
  onProgress?: (m: string) => void;
}): Promise<WhyReport> {
  const b = o.bundle ?? (await traceProject(o));
  try {
    const located = mergeHotSpots(b.types.hotSpots.slice(0, 80).map((h) => ({ ...h, line: locate(h, o.cwd) })));
    const dups = duplicatePackages(b.explain);
    for (const d of b.analyze.duplicatePackages) if (!dups.some((x) => x.name === d.name)) dups.push(duplicateFromAnalyzeTrace(d, o.cwd));
    const pats = patterns(b, o.cwd, located);
    const items: WhyItem[] = [
      ...b.summary.fileTimes.slice(0, 5).map((f) => ({
        kind: "file" as const,
        what: `Checking ${f.file} takes ${ms(f.checkMs)}`,
        where: { file: f.file },
        evidence: [`${ms(f.checkMs)} in checkSourceFile${b.summary.checkers > 1 ? ` (summed over ${b.summary.checkers} checkers)` : ""}, ${round((f.checkMs / (b.summary.totalCheckMs || 1)) * 100, 1)}% of check time (trace)`],
      })),
      ...b.summary.expressions.slice(0, 5).map((e) => ({
        kind: "expression" as const,
        what: `Expression at ${e.file}:${e.line} takes ${ms(e.checkMs)}`,
        where: { file: e.file, line: e.line, column: e.column },
        evidence: [`${ms(e.checkMs)} in ${e.kind} (trace)`],
      })),
      ...located.slice(0, 8).map((h) => ({
        kind: "instantiations" as const,
        what: `${h.count.toLocaleString("en-US")} types created from ${h.name}`,
        where: { file: h.file, line: h.line },
        evidence: [h.perChecker ? `per checker: ${Object.entries(h.perChecker).map(([c, n]) => `#${c} ${n.toLocaleString("en-US")}`).join(", ")}` : `${round((h.count / (b.types.totalTypes || 1)) * 100, 1)}% of all types (trace types)`],
      })),
      ...dups.map((d) => ({
        kind: "duplicate-package" as const,
        what: `${d.name} is loaded ${d.instances.length} times`,
        evidence: d.instances.map((i) => `${i.version ?? "?"} at ${i.path}`),
        fix: "Deduplicate it in your lockfile",
        docs: docsUrl("duplicate-packages"),
      })),
      ...pats,
    ];
    const traceFile = path.join(b.dir, "trace.json");
    return {
      compiler: o.compiler,
      project: o.project,
      cwd: o.cwd,
      traceDir: b.dir,
      checkers: b.summary.checkers,
      totalCheckMs: b.summary.totalCheckMs,
      topFiles: b.summary.fileTimes.slice(0, 15),
      topExpressions: b.summary.expressions.slice(0, 15),
      instantiationHotSpots: located.slice(0, 20),
      duplicates: dups,
      patterns: pats,
      items,
      perfetto: { file: traceFile, url: "https://ui.perfetto.dev" },
    };
  } finally {
    if (!o.keepTrace && !o.bundle) b.dispose();
  }
}
