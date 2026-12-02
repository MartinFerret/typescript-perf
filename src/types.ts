/* Public types of typescript-perf. Everything here is part of the JSON output
   (schema "typescript-perf/v1", documented in docs/schema.md and checked against
   schema/typescript-perf-v1.schema.json in the tests). */

export interface CompilerInfo {
  name: "typescript";
  /** Package version, e.g. "6.0.3" or "7.0.2". */
  version: string;
  major: number;
  /** Executable that was run: a Node launcher or a native binary. */
  bin: string;
  /** TypeScript 7 / native preview (Go compiler). */
  native: boolean;
  /** Which package it came from, or "explicit" for --tsc. */
  source: "typescript" | "@typescript/native-preview" | "explicit";
}

/** Optional flags the installed compiler supports, read from `tsc --help --all`, never hard-coded. */
export interface CompilerCapabilities {
  checkers: boolean;
  singleThreaded: boolean;
  builders: boolean;
  generateTrace: boolean;
  explainFiles: boolean;
}

/** Median of the measured runs, with the range. `values` keeps every run, in order. */
export interface Stat {
  median: number;
  min: number;
  max: number;
  values: number[];
}

/** One tsconfig's numbers. Memory is what the compiler reports ("Memory used"), not the process RSS. */
export interface ProjectMetrics {
  project: string;
  checkTimeMs: Stat;
  totalTimeMs?: Stat;
  memoryMB?: Stat;
  files?: Stat;
  lines?: number;
  types?: Stat;
  instantiations?: Stat;
  symbols?: Stat;
}

export type CounterStability = "identical" | "varies";

export interface Stability {
  /** Types, instantiations and files across runs: identical on TypeScript 5/6, may vary on 7. */
  counters: CounterStability;
  /** Largest spread of a counter across runs, in percent of its median. */
  counterSpreadPct: number;
  /** Check time spread (max - min) in percent of its median: the run-to-run noise. */
  checkTimeSpreadPct: number;
}

export interface Measurement {
  compiler: CompilerInfo;
  /** tsconfig, relative to cwd. */
  project: string;
  cwd: string;
  /** "project": one tsc -p run per measurement; "build": tsc -b over project references. */
  mode: "project" | "build";
  runs: number;
  warmup: boolean;
  /** Extra compiler flags this measurement used (e.g. --skipLibCheck when verifying a fix). */
  flags: string[];
  total: ProjectMetrics;
  /** Per referenced project, in build order (build mode only). */
  projects?: ProjectMetrics[];
  stability: Stability;
  /** Compiler errors and warnings, exactly as printed (with --pretty false), sorted. */
  diagnostics: string[];
  /** Reasons these numbers may not mean what they seem (e.g. the compiler stopped on tsconfig errors). */
  warnings: string[];
}

export type Severity = "high" | "medium" | "low";
export type VerificationStatus = "verified" | "suggested" | "rejected";

export interface Verification {
  status: VerificationStatus;
  detail: string;
  /** How the fix was tried: the flags or temporary tsconfig typescript-perf measured with. */
  method?: string;
  before?: { checkTimeMs: Stat };
  after?: { checkTimeMs: Stat };
  /** Byte-identical diagnostics before and after. Required for "verified". */
  diagnosticsIdentical?: boolean;
}

export interface Location {
  file: string;
  line?: number;
  column?: number;
}

export type FindingId =
  | "skip-lib-check"
  | "implicit-types"
  | "stray-files"
  | "barrel-imports"
  | "duplicate-packages"
  | "explicit-return-types"
  | "checkers";

export interface Finding {
  id: FindingId;
  severity: Severity;
  title: string;
  /** Measured facts, one per line. A finding is never reported without them. */
  evidence: string[];
  why: string;
  fix: string;
  where?: Location[];
  /** Machine-applicable change, when there is one. */
  patch?: { compilerOptions?: Record<string, unknown>; exclude?: string[]; command?: string };
  verification: Verification;
  docs: string;
  /** Lab experiment that measured this pattern, when there is one. */
  lab?: string;
}

export type CheckStatus = "passed" | "finding" | "not-applicable";

/** One check typescript-perf ran, whatever its outcome: what is fine is reported too. */
export interface Check {
  id: FindingId;
  status: CheckStatus;
  /** What was measured or why it does not apply, in one sentence. */
  detail: string;
}

export interface FileTime {
  file: string;
  checkMs: number;
  checker?: number;
}

export interface ExpressionTime {
  file: string;
  line: number;
  column: number;
  checkMs: number;
  kind: string;
}

export interface InstantiationHotSpot {
  /** Alias, interface or class name of the generic declaration. */
  name: string;
  file: string;
  line: number;
  /** Types created from this declaration, summed over checkers. */
  count: number;
  /** Per checker on TypeScript 7 (checker id -> count). */
  perChecker?: Record<string, number>;
}

export interface DuplicatePackage {
  name: string;
  instances: { path: string; version?: string; files: number }[];
  /** Check time of all copies' files, from the trace, when available. */
  checkMs?: number;
  source: "analyze-trace" | "explainFiles";
}

export type PatternId =
  | "mapped-type-as-remap"
  | "recursive-conditional"
  | "barrel-reexports"
  | "template-literal-union"
  | "variance";

export interface WhyItem {
  kind: "file" | "expression" | "instantiations" | "duplicate-package" | "pattern";
  pattern?: PatternId;
  what: string;
  where?: Location;
  evidence: string[];
  why?: string;
  fix?: string;
  docs?: string;
}

export interface WhyReport {
  compiler: CompilerInfo;
  project: string;
  /** Project directory. */
  cwd?: string;
  traceDir: string;
  /** Number of checkers in the trace (1 on TypeScript 5/6). */
  checkers: number;
  totalCheckMs: number;
  topFiles: FileTime[];
  topExpressions: ExpressionTime[];
  instantiationHotSpots: InstantiationHotSpot[];
  duplicates: DuplicatePackage[];
  patterns: WhyItem[];
  items: WhyItem[];
  /** How to open the trace in Perfetto (printed with --open). */
  perfetto: { file: string; url: string };
}

export type DeltaMetric = "checkTimeMs" | "totalTimeMs" | "memoryMB" | "types" | "instantiations" | "symbols" | "files";

export interface MetricDelta {
  metric: DeltaMetric;
  base: Stat;
  head: Stat;
  delta: number;
  deltaPct: number;
  /** Run-to-run spread on each side, in the metric's unit. */
  noise: { base: number; head: number };
  withinNoise: boolean;
}

export interface DeclarationDelta {
  name: string;
  file: string;
  line: number;
  base: number;
  head: number;
  delta: number;
}

/** One metric's `--fail-on` limits and what the comparison measured against them. */
export interface ThresholdResult {
  metric: DeltaMetric;
  /** Relative limit, in percent of the base (`metric:5%`). */
  limitPct?: number;
  /** Absolute limit, in the metric's unit (`metric:+2000`). */
  limitAbs?: number;
  delta: number;
  deltaPct: number;
  /** Which of the given limits the growth is above. A metric fails only when it is above every limit given for it. */
  exceeded: { pct?: boolean; abs?: boolean };
  /** "skipped": the limit could not be applied (different compilers, timings from another machine, metric not reported). */
  status: "pass" | "fail" | "skipped";
  /** The outcome in a few words, without the metric's name: for tables. */
  reason: string;
  /** The outcome as a full sentence. On a failure: what was exceeded, by how much, and how to change the limit. */
  message: string;
}

export interface Comparison {
  /** "git": working tree vs a ref, interleaved runs. "snapshots": two files written by `snapshot`. Absent before 0.3: "git". */
  source?: "git" | "snapshots";
  /** Git ref, or the base snapshot's file name. */
  baseRef: string;
  /** Commit of the base. Empty when a snapshot was taken outside a git repository. */
  baseSha: string;
  /** The head snapshot's file name (snapshots only). */
  headRef?: string;
  headSha?: string;
  compiler: CompilerInfo;
  runs: number;
  deltas: MetricDelta[];
  base: Measurement;
  head: Measurement;
  /** Instantiation delta attributed to declarations (with --why). */
  attribution?: DeclarationDelta[];
  /** Thresholds from --fail-on that were crossed. */
  failures: string[];
  /** Every --fail-on limit with its outcome, including those that passed. */
  thresholds?: ThresholdResult[];
  /** Why parts of this comparison do not mean what they seem (different compilers, timings from another machine). */
  warnings?: string[];
  /** False when the two snapshots were not measured in the same session on the same machine: timings are shown, never judged. */
  timesComparable?: boolean;
}

/** What `snapshot` adds to a measurement so that `compare` can read it later. */
export interface SnapshotInfo {
  /** Git ref given with --ref (absent: the working tree). */
  ref?: string;
  /** Commit that was measured, when in a git repository. */
  sha?: string;
  /** True when the working tree had uncommitted changes. */
  dirty?: boolean;
  /** Opaque id of the machine and CI run: two snapshots with the same id have comparable timings. */
  session: string;
  takenAt: string;
  /** Types created per declaration (with --why), largest first. */
  declarations?: { name: string; file: string; line: number; count: number }[];
  /** Set when `declarations` was cut: every declaration left out created at most this many types. */
  declarationsCutoff?: number;
}

export type BudgetMetric = "instantiations" | "types" | "checkTimeMs" | "memoryMB";

export interface BudgetRule {
  max: number;
  /** Allowed excess, in percent of max. Default 0 on TypeScript 5/6; 1% for counters on TypeScript 7. */
  tolerance?: number;
}

export type BudgetConfig = Partial<Record<BudgetMetric, number | BudgetRule>>;

export interface TypeScriptPerfConfig {
  project?: string;
  runs?: number;
  warmup?: boolean;
  budget?: BudgetConfig;
  /** Default `--fail-on` rules of `compare`, e.g. ["instantiations:5%", "instantiations:+2000"]. */
  failOn?: string[];
}

export interface BudgetResult {
  metric: BudgetMetric;
  max: number;
  tolerancePct: number;
  limit: number;
  actual: number;
  status: "pass" | "fail";
  message: string;
}

export interface BudgetReport {
  configPath: string;
  passed: boolean;
  results: BudgetResult[];
  measurement: Measurement;
}

export interface Ts7Side {
  compiler: CompilerInfo;
  measurement: Measurement;
}

export interface Ts7Report {
  from: Ts7Side;
  to: Ts7Side;
  singleThreaded?: Measurement;
  checkers?: { value: number; checkTimeMs: Stat; totalTimeMs?: Stat }[];
  diagnostics: { added: string[]; removed: string[] };
  config: {
    /** Options the current compiler reports as deprecated (its own diagnostics). */
    deprecated: string[];
    /** Options TypeScript 7 reports as removed or invalid (its own diagnostics). */
    removed: string[];
  };
  summary: string[];
  /** Conditions whose check-time spread is above the noise threshold (also in the summary). */
  warnings: string[];
}

export interface Environment {
  node: string;
  platform: string;
  arch: string;
  cpus: number;
  cpuModel: string;
  memoryGB: number;
  ci: boolean;
}

export type Command = "analyze" | "why" | "compare" | "budget" | "ts7" | "snapshot";

/** Top-level JSON output of every command. */
export interface Report {
  schema: "typescript-perf/v1";
  tool: { name: "typescript-perf"; version: string };
  command: Command;
  environment: Environment;
  measurement?: Measurement;
  findings?: Finding[];
  /** Every check that ran on `analyze`, including those that passed. */
  checks?: Check[];
  why?: WhyReport;
  comparison?: Comparison;
  budget?: BudgetReport;
  ts7?: Ts7Report;
  /** `snapshot`: where and when `measurement` was taken. */
  snapshot?: SnapshotInfo;
}
