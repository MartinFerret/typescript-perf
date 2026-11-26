import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ranOutOfMemory, run } from "./runner.js";
import { streamJsonArray } from "./stream-json.js";
import type { CompilerInfo, DuplicatePackage, ExpressionTime, FileTime, InstantiationHotSpot } from "./types.js";
import type { EffectiveConfig } from "./detect.js";

/* Reading `--generateTrace` output. TypeScript 5/6 write trace.json and
   types.json; TypeScript 7 writes one trace.json, one types_N.json per
   checker and a legend.json, and type ids repeat across checkers, so every
   type is keyed by (checker, id). Files are streamed, never loaded whole. */

export async function generateTrace(o: {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  config: EffectiveConfig;
  dir: string;
  build?: boolean;
  flags?: string[];
}): Promise<{ output: string; code: number | null }> {
  const base = o.build
    ? ["-b", o.project, "--force"]
    : ["-p", o.project, "--noEmit", ...(o.config.compilerOptions.incremental === true && o.config.compilerOptions.composite !== true ? ["--incremental", "false"] : [])];
  const r = await run(o.compiler.bin, [...base, "--generateTrace", o.dir, "--pretty", "false", ...(o.flags ?? [])], { cwd: o.cwd });
  return { output: r.output, code: r.code };
}

interface TypeSource {
  typesPath: string;
  checker: number;
}

/** trace.json and the types files, from legend.json (TS 7) or the file names (TS 5/6). */
export function traceFiles(dir: string): { tracePaths: string[]; typeSources: TypeSource[] } {
  const legendPath = path.join(dir, "legend.json");
  if (existsSync(legendPath)) {
    const legend = JSON.parse(readFileSync(legendPath, "utf8")) as { tracePath: string; typesPath?: string; checkerId?: number }[];
    const tracePaths = [...new Set(legend.map((l) => l.tracePath))];
    const typeSources = legend.filter((l) => l.typesPath).map((l, i) => ({ typesPath: l.typesPath!, checker: l.checkerId ?? i }));
    return { tracePaths, typeSources };
  }
  const names = readdirSync(dir);
  const tracePaths = names.filter((n) => /^trace(\.\d+)?\.json$/.test(n)).map((n) => path.join(dir, n));
  const typeSources = names
    .filter((n) => /^types(\.\d+)?\.json$/.test(n))
    .map((n, i) => ({ typesPath: path.join(dir, n), checker: i }));
  return { tracePaths, typeSources };
}

/**
 * Why the files of a traced compile cannot be analyzed, or undefined when they can.
 * The compiler writes trace.json while it checks and the types files at the very end, so a
 * compile that ran out of memory leaves a trace that looks usable but stops early and has
 * no types. Analyzing it would report partial numbers as if they were complete.
 */
export function incompleteTrace(
  files: { tracePaths: string[]; typeSources: { typesPath: string }[] },
  res: { output: string; code: number | null },
): string | undefined {
  if (!files.tracePaths.length) return "The compiler wrote no trace";
  if (ranOutOfMemory(res)) return "The trace is incomplete";
  const unfinished = files.tracePaths.find((p) => !endsWith(p, "]"));
  if (unfinished) return `The trace is incomplete (${path.basename(unfinished)} is not terminated)`;
  const missing = files.typeSources.find((t) => !existsSync(t.typesPath));
  if (!files.typeSources.length || missing) {
    return `The trace is incomplete (${missing ? `${path.basename(missing.typesPath)} is missing` : "the compiler wrote no types file"})`;
  }
  return undefined;
}

/** Whether the last non-blank character of a file is `char`, read from the end. */
function endsWith(file: string, char: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const length = Math.min(size, 64);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, size - length);
    return buf.toString("utf8").trimEnd().endsWith(char);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const CHECK_EVENTS = new Set(["checkExpression", "checkVariableDeclaration", "checkDeferredNode", "checkSourceFile"]);

interface OpenEvent {
  name: string;
  ts: number;
  args: Record<string, unknown>;
  /** Time spent in nested events of the same kind (for exclusive variance time). */
  nestedUs?: number;
}

export interface TraceSummary {
  checkers: number;
  totalCheckMs: number;
  fileTimes: FileTime[];
  expressions: ExpressionTime[];
  /** Variance computation time per (checker, type id), in ms. */
  variance: Map<string, number>;
  /** Relation time per (checker, type id) of the source or target type, in ms. */
  relationMsByType: Map<string, number>;
  depthLimitEvents: number;
  /** Depth-limit events per type ((checker:id) -> count), from their typeId/sourceId/targetId. */
  depthLimitByType: Map<string, number>;
}

const key = (checker: number, id: number) => `${checker}:${id}`;

/** Stream trace.json: per-file check time, top expressions, variance and relation time. */
export async function summarizeTrace(tracePaths: string[], cwd: string): Promise<TraceSummary> {
  const fileMs = new Map<string, number>();
  const exprs: { path: string; pos: number; dur: number; kind: string }[] = [];
  const variance = new Map<string, number>();
  const relationMsByType = new Map<string, number>();
  const checkers = new Set<number>();
  let depthLimitEvents = 0;
  const depthLimitByType = new Map<string, number>();
  const finishedVariance = new Map<string, { ts: number; dur: number }[]>();
  const stacks = new Map<string, OpenEvent[]>();

  const closeSpan = (name: string, args: Record<string, unknown>, durUs: number) => {
    const checker = typeof args.checkerId === "number" ? args.checkerId : 0;
    checkers.add(checker);
    const ms = durUs / 1000;
    if (name === "checkSourceFile" && typeof args.path === "string") {
      fileMs.set(args.path, (fileMs.get(args.path) ?? 0) + ms);
    } else if (CHECK_EVENTS.has(name) && typeof args.path === "string" && typeof args.pos === "number") {
      exprs.push({ path: args.path, pos: args.pos, dur: ms, kind: name });
      if (exprs.length > 2000) {
        exprs.sort((a, b) => b.dur - a.dur);
        exprs.length = 200;
      }
    } else if (name === "getVariancesWorker" && typeof args.id === "number") {
      const k = key(checker, args.id);
      variance.set(k, (variance.get(k) ?? 0) + ms);
    } else if ((name === "structuredTypeRelatedTo" || name === "checkTypeRelatedTo") && typeof args.sourceId === "number") {
      for (const id of [args.sourceId, args.targetId]) {
        if (typeof id !== "number") continue;
        const k = key(checker, id);
        relationMsByType.set(k, (relationMsByType.get(k) ?? 0) + ms);
      }
    }
  };

  for (const tracePath of tracePaths) {
    await streamJsonArray(tracePath, (ev) => {
      const name = ev.name as string;
      const ph = ev.ph as string;
      const args = (ev.args ?? {}) as Record<string, unknown>;
      if (/DepthLimit/.test(name)) {
        depthLimitEvents++;
        // instantiateType_DepthLimit carries typeId; the relation ones carry sourceId/targetId.
        const checker = typeof args.checkerId === "number" ? args.checkerId : 0;
        for (const id of [args.typeId, args.sourceId, args.targetId]) {
          if (typeof id === "number") depthLimitByType.set(key(checker, id), (depthLimitByType.get(key(checker, id)) ?? 0) + 1);
        }
      }
      if (ph === "X" && name === "getVariancesWorker") {
        // Complete events are written when they end, children before their parent: subtract the
        // variance computations this one contains, so nested ones are not counted twice.
        const ts = Number(ev.ts);
        const dur = Number(ev.dur ?? 0);
        const th = `${ev.pid}:${ev.tid}`;
        const done = finishedVariance.get(th) ?? [];
        const inside = done.filter((c) => c.ts >= ts && c.ts + c.dur <= ts + dur);
        finishedVariance.set(th, [...done.filter((c) => !inside.includes(c)), { ts, dur }]);
        closeSpan(name, args, dur - inside.reduce((a, c) => a + c.dur, 0));
      } else if (ph === "X") {
        closeSpan(name, args, Number(ev.dur ?? 0));
      } else if (ph === "B" || ph === "E") {
        const stackKey = `${ev.pid}:${ev.tid}`;
        let stack = stacks.get(stackKey);
        if (!stack) stacks.set(stackKey, (stack = []));
        if (ph === "B") stack.push({ name, ts: Number(ev.ts), args, nestedUs: 0 });
        else {
          const open = stack.pop();
          if (open && open.name === name) {
            const dur = Number(ev.ts) - open.ts;
            if (name === "getVariancesWorker") {
              // Variance computations nest (ArraySlice needs _ArraySlice...): keep each one's own time only.
              const parent = [...stack].reverse().find((e) => e.name === "getVariancesWorker");
              if (parent) parent.nestedUs = (parent.nestedUs ?? 0) + dur;
              closeSpan(name, { ...open.args, ...args }, dur - (open.nestedUs ?? 0));
            } else closeSpan(name, { ...open.args, ...args }, dur);
          }
        }
      }
    });
  }

  exprs.sort((a, b) => b.dur - a.dur);
  const fileTimes = [...fileMs.entries()]
    .map(([file, ms]) => ({ file: displayPath(file, cwd), checkMs: round1(ms) }))
    .sort((a, b) => b.checkMs - a.checkMs);
  // Nested check events at the same position (a call and its arguments) are one expression.
  const seenPos = new Set<string>();
  const unique = exprs.filter((e) => {
    const k = `${e.path}:${e.pos}`;
    if (seenPos.has(k)) return false;
    seenPos.add(k);
    return true;
  });
  const expressions = unique
    .slice(0, 50)
    .map((e) => ({ ...positionOf(e.path, e.pos, cwd), checkMs: round1(e.dur), kind: e.kind }))
    .filter((e): e is ExpressionTime => e.line > 0);
  return {
    checkers: Math.max(1, checkers.size),
    totalCheckMs: round1([...fileMs.values()].reduce((a, b) => a + b, 0)),
    fileTimes,
    expressions,
    variance,
    relationMsByType,
    depthLimitEvents,
    depthLimitByType,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface TypeInfo {
  name: string;
  file: string;
  line: number;
  /** Start offset of the declaration, from line and character. */
  character: number;
}

export interface TypesSummary {
  /** Types created from each declaration, by checker. */
  hotSpots: InstantiationHotSpot[];
  /** Indexed accesses per object-type declaration (call sites of a mapped type). */
  indexedAccessByDecl: Map<string, number>;
  /** Large unions: (checker:id) -> member count, for relation-time attribution. */
  bigUnions: Map<string, { members: number; literals: number; decl?: TypeInfo }>;
  /** Declaration of each type id that later analysis needs. */
  declOf: (checker: number, id: number) => TypeInfo | undefined;
  totalTypes: number;
}

/**
 * Stream the types files: count the types created from each generic
 * declaration (instantiations), per checker, and keep just enough to name
 * the declarations later. Memory: two small numbers per type.
 */
export async function summarizeTypes(sources: TypeSource[], cwd: string, keepIds: Set<string> = new Set()): Promise<TypesSummary> {
  const files: string[] = [];
  const fileIndex = new Map<string, number>();
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const intern = (arr: string[], idx: Map<string, number>, s: string) => {
    let i = idx.get(s);
    if (i === undefined) {
      i = arr.length;
      arr.push(s);
      idx.set(s, i);
    }
    return i;
  };
  // (checker:id) -> packed declaration [name, file, line, character]
  const decls = new Map<string, [number, number, number, number]>();
  const instCounts = new Map<string, number>(); // (checker:targetId) -> count
  const ownCounts = new Map<string, number>(); // declKey -> count, types without instantiatedType
  const indexedOn = new Map<string, number>(); // (checker:objectTypeId) -> count
  const bigUnions: TypesSummary["bigUnions"] = new Map();
  let totalTypes = 0;

  for (const src of sources) {
    const checker = src.checker;
    await streamJsonArray(src.typesPath, (t) => {
      totalTypes++;
      const id = t.id as number;
      const fd = t.firstDeclaration as { path: string; start?: { line: number; character: number } } | undefined;
      // Anonymous types (mapped and object literal types, "__type") and type parameters are
      // attributed to the declaration that encloses them, found in the source text.
      const flags = (t.flags as string[] | undefined) ?? [];
      const anonymous = typeof t.symbolName === "string" && (t.symbolName.startsWith("__") || flags.includes("TypeParameter"));
      if (fd?.path && typeof t.symbolName === "string") {
        decls.set(key(checker, id), [intern(names, nameIndex, anonymous ? "" : t.symbolName), intern(files, fileIndex, fd.path), fd.start?.line ?? 0, fd.start?.character ?? 0]);
      }
      if (typeof t.instantiatedType === "number") {
        const k = key(checker, t.instantiatedType);
        instCounts.set(k, (instCounts.get(k) ?? 0) + 1);
      } else if (fd?.path && typeof t.symbolName === "string") {
        const k = `${anonymous ? "" : t.symbolName}\u0000${fd.path}\u0000${fd.start?.line ?? 0}\u0000${checker}`;
        ownCounts.set(k, (ownCounts.get(k) ?? 0) + 1);
      }
      if (typeof t.indexedAccessObjectType === "number") {
        const k = key(checker, t.indexedAccessObjectType);
        indexedOn.set(k, (indexedOn.get(k) ?? 0) + 1);
      }
      const members = t.unionTypes as number[] | undefined;
      if (members && members.length >= 500) bigUnions.set(key(checker, id), { members: members.length, literals: 0 });
    });
  }

  // 1-based line of the declaration, whatever the compiler's convention.
  const named = (name: string, file: string, line: number): { name: string; line: number } => {
    const e = enclosingDeclaration(file, line);
    if (!name) return e ? { name: e.name, line: e.line + 1 } : { name: "(anonymous types)", line: 0 };
    return e && e.name === name ? { name, line: e.line + 1 } : { name, line };
  };
  const declOf = (checker: number, id: number): TypeInfo | undefined => {
    const d = decls.get(key(checker, id));
    if (!d) return undefined;
    const n = named(names[d[0]], files[d[1]], d[2]);
    return { name: n.name, file: displayPath(files[d[1]], cwd), line: n.line, character: d[3] };
  };

  // Group instantiation counts by declaration, across checkers.
  const grouped = new Map<string, InstantiationHotSpot>();
  const add = (name: string, file: string, line: number, checker: number | undefined, count: number) => {
    const k = `${name}\u0000${file}\u0000${line}`;
    let h = grouped.get(k);
    if (!h) grouped.set(k, (h = { name, file, line, count: 0 }));
    h.count += count;
    if (checker !== undefined && sources.length > 1) {
      h.perChecker ??= {};
      h.perChecker[String(checker)] = (h.perChecker[String(checker)] ?? 0) + count;
    }
  };
  for (const [k, count] of instCounts) {
    const [checker, id] = k.split(":").map(Number);
    const d = declOf(checker, id);
    if (d) add(d.name, d.file, d.line, checker, count);
  }
  for (const [k, count] of ownCounts) {
    const [name, file, line, checker] = k.split("\u0000");
    const n = named(name, file, Number(line));
    add(n.name, displayPath(file, cwd), n.line, Number(checker), count);
  }
  const indexedAccessByDecl = new Map<string, number>();
  for (const [k, count] of indexedOn) {
    const [checker, id] = k.split(":").map(Number);
    const d = declOf(checker, id);
    if (!d) continue;
    const dk = `${d.name}\u0000${d.file}\u0000${d.line}`;
    indexedAccessByDecl.set(dk, (indexedAccessByDecl.get(dk) ?? 0) + count);
  }
  for (const [k, u] of bigUnions) {
    const [checker, id] = k.split(":").map(Number);
    u.decl = declOf(checker, id);
  }
  void keepIds;
  return {
    hotSpots: [...grouped.values()].sort((a, b) => b.count - a.count),
    indexedAccessByDecl,
    bigUnions,
    declOf,
    totalTypes,
  };
}

/**
 * The named declaration (type alias, interface, class, function...) that
 * encloses a position: the nearest one starting at or above the line. Lines
 * are 0-based on TypeScript 5/6 and 1-based on 7: searching upward from the
 * later of the two covers both.
 */
const DECL = /^\s*(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:type|interface|class|function|const|let|var|enum|namespace)\s+([A-Za-z_$][\w$]*)/;
export function enclosingDeclaration(file: string, line: number): { name: string; line: number } | undefined {
  const text = source(file);
  if (text === null) return undefined;
  const lines = text.split("\n");
  for (let i = Math.min(line + 1, lines.length - 1); i >= 0; i--) {
    const m = lines[i].match(DECL);
    if (m) return { name: m[1], line: i };
  }
  return undefined;
}

/** Real-case, cwd-relative path (TypeScript 5/6 lower-case paths on case-insensitive file systems). */
export function displayPath(p: string, cwd: string): string {
  let real = p;
  try {
    if (existsSync(p)) real = realpathSync.native(p);
  } catch {
    /* keep as is */
  }
  const rel = path.relative(realOrSelf(cwd), real);
  return rel.startsWith("..") || path.isAbsolute(rel) ? real : rel;
}

const realOrSelf = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

const sourceCache = new Map<string, string | null>();
function source(file: string): string | null {
  if (!sourceCache.has(file)) {
    try {
      sourceCache.set(file, readFileSync(file, "utf8"));
    } catch {
      sourceCache.set(file, null);
    }
  }
  return sourceCache.get(file) ?? null;
}

/** 1-based line and column of a node, skipping the leading trivia the trace position includes. */
export function positionOf(file: string, pos: number, cwd: string): { file: string; line: number; column: number } {
  const text = source(file) ?? source(realOrSelf(file));
  if (!text) return { file: displayPath(file, cwd), line: 0, column: 0 };
  let i = pos;
  while (i < text.length) {
    if (/\s/.test(text[i])) i++;
    else if (text.startsWith("//", i)) i = text.indexOf("\n", i) === -1 ? text.length : text.indexOf("\n", i);
    else if (text.startsWith("/*", i)) i = text.indexOf("*/", i) === -1 ? text.length : text.indexOf("*/", i) + 2;
    else break;
  }
  let line = 1;
  let lastNl = -1;
  for (let j = 0; j < i && j < text.length; j++) {
    if (text.charCodeAt(j) === 10) {
      line++;
      lastNl = j;
    }
  }
  return { file: displayPath(file, cwd), line, column: i - lastNl };
}

/** Text of a declaration, from its file and (0-based) line, for pattern checks. */
export function declarationText(file: string, line: number, cwd: string, maxLines = 40): string | null {
  const abs = path.isAbsolute(file) ? file : path.join(cwd, file);
  const text = source(abs);
  if (!text) return null;
  return text.split("\n").slice(line, line + maxLines).join("\n");
}

export interface AnalyzeTraceResult {
  hotSpots: { description: string; timeMs: number; path?: string; startLine?: number; children?: unknown[] }[];
  duplicatePackages: { name: string; instances: { path: string; version?: string }[] }[];
}

/** Run @typescript/analyze-trace (it reads TypeScript 5, 6 and 7 traces) in JSON mode. */
export async function runAnalyzeTrace(dir: string, cwd: string): Promise<AnalyzeTraceResult> {
  const require = createRequire(import.meta.url);
  const pkgJson = require.resolve("@typescript/analyze-trace/package.json");
  const bin = path.join(path.dirname(pkgJson), "bin", "analyze-trace");
  const r = await run(bin, [dir, "--json", "--skipMillis", "20", "--forceMillis", "100", "--expandTypes", "false"], { cwd });
  const start = r.output.indexOf("{");
  const result: AnalyzeTraceResult = { hotSpots: [], duplicatePackages: [] };
  if (start === -1) return result;
  try {
    const parsed = JSON.parse(r.output.slice(start)) as { results?: { highlights?: Partial<AnalyzeTraceResult> }[] };
    for (const res of parsed.results ?? []) {
      result.hotSpots.push(...(res.highlights?.hotSpots ?? []));
      result.duplicatePackages.push(...(res.highlights?.duplicatePackages ?? []));
    }
  } catch {
    /* unstable format: keep what we have */
  }
  return result;
}

export function duplicateFromAnalyzeTrace(d: AnalyzeTraceResult["duplicatePackages"][number], cwd: string): DuplicatePackage {
  return { name: d.name, instances: d.instances.map((i) => ({ path: displayPath(i.path, cwd), version: i.version, files: 0 })), source: "analyze-trace" };
}
