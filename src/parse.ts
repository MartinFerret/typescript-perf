/* Parsers for the compiler's own text output. typescript-perf only uses the CLI
   (TypeScript 7 has no stable API), so these are the contract with the
   compiler. Every field is optional: TypeScript 5, 6 and 7 print different
   sets of lines. Tested against real outputs in tests/data/. */

export interface RunMetrics {
  checkTimeMs?: number;
  totalTimeMs?: number;
  configTimeMs?: number;
  emitTimeMs?: number;
  /** Compiler-reported "Memory used", in MB (the V8 heap on TS 5/6, the Go heap on TS 7). */
  memoryMB?: number;
  memoryAllocs?: number;
  files?: number;
  /** TS 7 prints one "Lines" total; TS 5/6 print per-category counts, summed here. */
  lines?: number;
  types?: number;
  instantiations?: number;
  symbols?: number;
  raw: Record<string, string>;
}

const TIME = /^([\d.]+)\s*(ms|s)$/;
const toMs = (v?: string) => {
  const m = v?.trim().match(TIME);
  return m ? Number(m[1]) * (m[2] === "s" ? 1000 : 1) : undefined;
};
const toInt = (v?: string) => {
  const n = v?.replace(/[,\s]/g, "");
  return n && /^\d+$/.test(n) ? Number(n) : undefined;
};
const toMB = (v?: string) => {
  const m = v?.trim().match(/^([\d.]+)\s*([KMG])B?$/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2].toUpperCase();
  return Math.round((unit === "K" ? n / 1024 : unit === "M" ? n : n * 1024) * 10) / 10;
};

/** A compiler diagnostic line, with or without a location. */
const DIAGNOSTIC = /^(?:\S.*?\(\d+,\d+\): )?(?:error|warning|message) TS\d+:/;

/** Parse one `--extendedDiagnostics` block. */
export function parseDiagnostics(output: string): RunMetrics {
  const raw: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    if (DIAGNOSTIC.test(line)) continue;
    const m = line.match(/^([A-Za-z][A-Za-z ()/.\-]*?):\s+(\S.*)$/);
    if (m) raw[m[1].trim()] = m[2].trim();
  }
  let lines = toInt(raw["Lines"]);
  if (lines === undefined) {
    const parts = Object.keys(raw).filter((k) => /^Lines of /.test(k)).map((k) => toInt(raw[k]) ?? 0);
    if (parts.length) lines = parts.reduce((a, b) => a + b, 0);
  }
  return {
    // TypeScript 6 omits "Check time" when nothing is checked (e.g. every file skipped by skipLibCheck).
    checkTimeMs: toMs(raw["Check time"]) ?? (raw["Files"] ? 0 : undefined),
    totalTimeMs: toMs(raw["Total time"]),
    configTimeMs: toMs(raw["Config time"]),
    emitTimeMs: toMs(raw["Emit time"]),
    memoryMB: toMB(raw["Memory used"]),
    memoryAllocs: toInt(raw["Memory allocs"]),
    files: toInt(raw["Files"]),
    lines,
    types: toInt(raw["Types"]),
    instantiations: toInt(raw["Instantiations"]),
    symbols: toInt(raw["Symbols"]),
    raw,
  };
}

/** `tsc -b --verbose --extendedDiagnostics`: one block per built project, in build order. */
export function parseBuildOutput(output: string): { project: string; metrics: RunMetrics }[] {
  const re = /Building project '([^']+)'/g;
  const marks = [...output.matchAll(re)];
  return marks.map((m, i) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index ?? output.length : output.length;
    return { project: m[1], metrics: parseDiagnostics(output.slice(start, end)) };
  });
}

/**
 * Compiler diagnostics exactly as printed with `--pretty false`: the error line
 * plus its indented continuation lines (message chains, related information).
 * Sorted, so two runs can be compared byte for byte.
 */
export function parseErrors(output: string): string[] {
  const blocks: string[] = [];
  let current: string[] | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (DIAGNOSTIC.test(line)) {
      if (current) blocks.push(current.join("\n"));
      current = [line.trimEnd()];
    } else if (current && /^\s+\S/.test(line) && !/^\s*[A-Za-z][A-Za-z ()/.\-]*?:\s+[\d.]+[KMGs]?\s*$/.test(line)) {
      current.push(line.trimEnd());
    } else if (current) {
      blocks.push(current.join("\n"));
      current = null;
    }
  }
  if (current) blocks.push(current.join("\n"));
  return blocks.sort();
}

export const sameDiagnostics = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Error codes and the option a tsconfig diagnostic is about, e.g. "target=ES5". */
export function configDiagnostics(diagnostics: string[]): { code: string; option: string; text: string }[] {
  const out: { code: string; option: string; text: string }[] = [];
  for (const d of diagnostics) {
    const m = d.match(/^(\S*?tsconfig[^(]*\.json)?(?:\(\d+,\d+\))?:? ?error (TS5\d{3}): (.*)$/m);
    if (!m) continue;
    const opt = m[3].match(/Option '([^']+)'/)?.[1] ?? m[3].match(/'([^']+)'/)?.[1] ?? "";
    out.push({ code: m[2], option: opt, text: d.split("\n")[0] });
  }
  return out;
}

export type FileReason =
  | { kind: "root"; text: string }
  | { kind: "import"; specifier: string; from: string; packageId?: string; text: string }
  | { kind: "library"; text: string }
  | { kind: "implicit-types"; name: string; packageId?: string; text: string }
  | { kind: "reference"; text: string }
  | { kind: "other"; text: string };

export interface ExplainedFile {
  file: string;
  reasons: FileReason[];
  packageId?: string;
}

/**
 * `--explainFiles`: why each file is in the program. TypeScript 5/6 indent the
 * reasons with two spaces, 7 with three: any indentation is accepted.
 */
export function parseExplainFiles(output: string): ExplainedFile[] {
  const files: ExplainedFile[] = [];
  let current: ExplainedFile | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      if (DIAGNOSTIC.test(line) || /^[A-Za-z][A-Za-z ]+:\s/.test(line) && !/\.[cm]?[jt]sx?$/.test(line)) {
        current = null;
        continue;
      }
      current = { file: line.trim(), reasons: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    const text = line.trim();
    const imp = text.match(/^Imported via (["'`])(.+?)\1 from file '([^']+)'(?: with packageId '([^']+)')?/);
    const implicit = text.match(/^Entry point for implicit type library '([^']+)'(?: with packageId '([^']+)')?/);
    let reason: FileReason;
    if (imp) reason = { kind: "import", specifier: imp[2], from: imp[3], packageId: imp[4], text };
    else if (implicit) reason = { kind: "implicit-types", name: implicit[1], packageId: implicit[2], text };
    else if (/^(Matched by include pattern|Part of 'files' list|Root file specified)/.test(text)) reason = { kind: "root", text };
    else if (/^(Default library|Library referenced via|Library ')/.test(text)) reason = { kind: "library", text };
    else if (/^(Referenced via|Type library referenced via|Entry point of type library)/.test(text)) reason = { kind: "reference", text };
    else reason = { kind: "other", text };
    current.reasons.push(reason);
    const pkg = (reason.kind === "import" || reason.kind === "implicit-types") && reason.packageId;
    if (pkg && !current.packageId) current.packageId = pkg;
  }
  return files;
}

/** `name/path@version` from a packageId. */
export function splitPackageId(id: string): { name: string; version: string } | null {
  const at = id.lastIndexOf("@");
  if (at <= 0) return null;
  const spec = id.slice(0, at);
  const version = id.slice(at + 1);
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  return { name, version };
}

/** Flags listed by `tsc --help --all`. */
export function parseHelpFlags(output: string): Set<string> {
  return new Set([...output.matchAll(/(?:^|\s)(--[a-zA-Z][a-zA-Z0-9]*)/g)].map((m) => m[1]));
}
