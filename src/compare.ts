import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { showConfig } from "./detect.js";
import { measure } from "./measure.js";
import { runCommand } from "./runner.js";
import { counterSpread, pctChange, round, stat } from "./stats.js";
import { traceProject } from "./why.js";
import type { Comparison, CompilerInfo, DeclarationDelta, DeltaMetric, Measurement, MetricDelta, Stat } from "./types.js";

export interface CompareOptions {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  /** Git ref to compare against, e.g. origin/main. */
  ref: string;
  runs?: number;
  warmup?: boolean;
  /** Attribute the instantiation delta to declarations (one trace per side). */
  why?: boolean;
  /** e.g. ["instantiations:5%", "checkTimeMs:10%"]: deltas above these make `failures` non-empty. */
  failOn?: string[];
  onProgress?: (m: string) => void;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const r = await runCommand("git", args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.output.trim()}`);
  return r.output.trim();
}

/** Link every node_modules folder of the current tree into the worktree, so both sides resolve the same packages. */
function linkNodeModules(from: string, to: string, depth = 0): void {
  if (depth > 4) return;
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === ".git") continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.name === "node_modules") {
      if (!existsSync(dst)) symlinkSync(src, dst, "dir");
    } else if (existsSync(dst) && !e.name.startsWith(".")) {
      linkNodeModules(src, dst, depth + 1);
    }
  }
}

const METRICS: { metric: DeltaMetric; pick: (m: Measurement) => Stat | undefined }[] = [
  { metric: "checkTimeMs", pick: (m) => m.total.checkTimeMs },
  { metric: "totalTimeMs", pick: (m) => m.total.totalTimeMs },
  { metric: "memoryMB", pick: (m) => m.total.memoryMB },
  { metric: "types", pick: (m) => m.total.types },
  { metric: "instantiations", pick: (m) => m.total.instantiations },
  { metric: "files", pick: (m) => m.total.files },
];

/** A delta is "within noise" when it is smaller than the spread measured on either side. */
export function delta(metric: DeltaMetric, base: Stat, head: Stat): MetricDelta {
  const d = head.median - base.median;
  const noise = { base: base.max - base.min, head: head.max - head.min };
  return {
    metric,
    base,
    head,
    delta: round(d, 2),
    deltaPct: pctChange(base.median, head.median),
    noise,
    withinNoise: Math.abs(d) <= Math.max(noise.base, noise.head),
  };
}

/** Parse "--fail-on instantiations:5%,checkTimeMs:10%". */
export function parseFailOn(spec: string[]): { metric: DeltaMetric; pct: number }[] {
  const out: { metric: DeltaMetric; pct: number }[] = [];
  for (const part of spec.flatMap((s) => s.split(","))) {
    const m = part.trim().match(/^(\w+):(\d+(?:\.\d+)?)%?$/);
    if (!m) throw new Error(`--fail-on: cannot read "${part}". Use metric:percent, e.g. instantiations:5%`);
    const metric = m[1] as DeltaMetric;
    if (!METRICS.some((x) => x.metric === metric)) throw new Error(`--fail-on: unknown metric "${metric}" (${METRICS.map((x) => x.metric).join(", ")})`);
    out.push({ metric, pct: Number(m[2]) });
  }
  return out;
}

export async function compare(o: CompareOptions): Promise<Comparison> {
  const runs = o.runs ?? 3;
  const warmup = o.warmup ?? true;
  const top = await git(o.cwd, ["rev-parse", "--show-toplevel"]);
  const baseSha = await git(o.cwd, ["rev-parse", "--verify", `${o.ref}^{commit}`]);
  const headSha = await git(o.cwd, ["rev-parse", "HEAD"]).catch(() => undefined);
  const rel = path.relative(top, o.cwd);
  const wtRoot = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-base-"));
  const wt = path.join(wtRoot, "tree");
  await git(o.cwd, ["worktree", "add", "--detach", wt, baseSha]);
  try {
    linkNodeModules(top, wt);
    const baseCwd = path.join(wt, rel);
    const headConfig = await showConfig(o.compiler, o.cwd, o.project);
    const baseConfig = await showConfig(o.compiler, baseCwd, o.project);
    // Interleaved: base, head, base, head... so a slow-down of the machine hits both sides alike.
    const baseRuns: Measurement[] = [];
    const headRuns: Measurement[] = [];
    if (warmup) {
      o.onProgress?.("warm-up");
      await measure({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig, runs: 1, warmup: false });
      await measure({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig, runs: 1, warmup: false });
    }
    // The order alternates (base-head, head-base, ...) so that running second, with a warmer
    // file cache, does not favour one side.
    const runBase = async (i: number) => {
      o.onProgress?.(`base run ${i + 1}/${runs}`);
      baseRuns.push(await measure({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig, runs: 1, warmup: false }));
    };
    const runHead = async (i: number) => {
      o.onProgress?.(`head run ${i + 1}/${runs}`);
      headRuns.push(await measure({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig, runs: 1, warmup: false }));
    };
    for (let i = 0; i < runs; i++) {
      if (i % 2 === 0) {
        await runBase(i);
        await runHead(i);
      } else {
        await runHead(i);
        await runBase(i);
      }
    }
    const base = merge(baseRuns, runs, warmup);
    const head = merge(headRuns, runs, warmup);
    const deltas = METRICS.flatMap(({ metric, pick }) => {
      const b = pick(base);
      const h = pick(head);
      return b && h ? [delta(metric, b, h)] : [];
    });
    let attribution: DeclarationDelta[] | undefined;
    if (o.why) {
      o.onProgress?.("tracing both sides");
      const [bt, ht] = [await traceProject({ compiler: o.compiler, cwd: baseCwd, project: o.project, config: baseConfig }), await traceProject({ compiler: o.compiler, cwd: o.cwd, project: o.project, config: headConfig })];
      try {
        const key = (h: { name: string; file: string }) => `${h.name}\u0000${h.file}`;
        // Several entries can name the same declaration (the alias and its anonymous parts): sum them.
        const sum = (hs: typeof bt.types.hotSpots) => {
          const m = new Map<string, { name: string; file: string; line: number; count: number }>();
          for (const h of hs) {
            const e = m.get(key(h));
            if (e) e.count += h.count;
            else m.set(key(h), { name: h.name, file: h.file, line: h.line, count: h.count });
          }
          return m;
        };
        const bm = sum(bt.types.hotSpots);
        const hm = sum(ht.types.hotSpots);
        const keys = new Set([...bm.keys(), ...hm.keys()]);
        attribution = [...keys]
          .map((k) => {
            const b = bm.get(k);
            const h = hm.get(k);
            const any = (h ?? b)!;
            return { name: any.name, file: any.file, line: any.line, base: b?.count ?? 0, head: h?.count ?? 0, delta: (h?.count ?? 0) - (b?.count ?? 0) };
          })
          .filter((d) => d.delta !== 0)
          .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
          .slice(0, 15);
      } finally {
        bt.dispose();
        ht.dispose();
      }
    }
    const failures: string[] = [];
    for (const rule of parseFailOn(o.failOn ?? [])) {
      const d = deltas.find((x) => x.metric === rule.metric);
      if (d && !d.withinNoise && d.deltaPct > rule.pct) failures.push(`${rule.metric} grew by ${d.deltaPct}% (limit ${rule.pct}%)`);
    }
    return { baseRef: o.ref, baseSha, headSha, compiler: o.compiler, runs, deltas, base, head, attribution, failures };
  } finally {
    await git(o.cwd, ["worktree", "remove", "--force", wt]).catch(() => undefined);
    rmSync(wtRoot, { recursive: true, force: true });
  }
}

/** Merge single-run measurements (interleaved) into one measurement per side. */
function merge(ms: Measurement[], runs: number, warmup: boolean): Measurement {
  const first = ms[0];
  const col = (pick: (m: Measurement) => Stat | undefined) => {
    const xs = ms.map((m) => pick(m)?.median).filter((v): v is number => typeof v === "number");
    return xs.length === ms.length ? stat(xs) : undefined;
  };
  const total = {
    project: first.total.project,
    checkTimeMs: col((m) => m.total.checkTimeMs)!,
    totalTimeMs: col((m) => m.total.totalTimeMs),
    memoryMB: col((m) => m.total.memoryMB),
    files: col((m) => m.total.files),
    lines: first.total.lines,
    types: col((m) => m.total.types),
    instantiations: col((m) => m.total.instantiations),
  };
  const counters = [total.types, total.instantiations, total.files].filter((s): s is Stat => Boolean(s));
  const varies = counters.some((s) => s.min !== s.max);
  return {
    ...first,
    runs,
    warmup,
    total,
    stability: {
      counters: varies ? "varies" : "identical",
      counterSpreadPct: Math.max(0, ...counters.map(counterSpread)),
      checkTimeSpreadPct: total.checkTimeMs.median ? round(((total.checkTimeMs.max - total.checkTimeMs.min) / total.checkTimeMs.median) * 100, 2) : 0,
    },
  };
}
