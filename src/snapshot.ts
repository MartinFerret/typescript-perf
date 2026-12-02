import { createHash } from "node:crypto";
import os from "node:os";
import { declarationCounts, git, withWorktree } from "./compare.js";
import { showConfig } from "./detect.js";
import { short } from "./format.js";
import { measure } from "./measure.js";
import { traceProject } from "./why.js";
import type { CompilerInfo, Measurement, SnapshotInfo } from "./types.js";

export interface SnapshotOptions {
  compiler: CompilerInfo;
  cwd: string;
  project: string;
  runs?: number;
  warmup?: boolean;
  /** Measure this git ref (in a temporary worktree) instead of the working tree. */
  ref?: string;
  /** Also record the types created per declaration (one traced compile). */
  why?: boolean;
  onProgress?: (m: string) => void;
}

/** Declarations kept in a snapshot. Beyond it the list is cut and the cutoff is recorded. */
export const MAX_DECLARATIONS = 500;

/**
 * An opaque id of where a snapshot was taken: the machine and, on CI, the run.
 * Two snapshots with the same id were measured side by side, so their timings
 * can be compared. Hashed, so that no host name ends up in a report.
 */
export function sessionId(env: NodeJS.ProcessEnv = process.env): string {
  const parts = [os.hostname(), env.RUNNER_NAME ?? "", env.GITHUB_RUN_ID ?? env.CI_PIPELINE_ID ?? env.BUILD_BUILDID ?? "", env.GITHUB_RUN_ATTEMPT ?? "", env.GITHUB_JOB ?? env.CI_JOB_ID ?? ""];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 12);
}

/**
 * Measure a project and describe where the numbers come from, for `compare` to
 * read later: on another job, or from a cache.
 */
export async function snapshot(o: SnapshotOptions): Promise<{ measurement: Measurement; snapshot: SnapshotInfo }> {
  const take = async (cwd: string): Promise<{ measurement: Measurement; declarations?: SnapshotInfo["declarations"]; cutoff?: number }> => {
    const config = await showConfig(o.compiler, cwd, o.project);
    const m = await measure({ compiler: o.compiler, cwd, project: o.project, config, runs: o.runs, warmup: o.warmup, onProgress: o.onProgress });
    // The snapshot describes the project, not the temporary worktree it was measured in.
    const measurement = { ...m, cwd: o.cwd };
    if (!o.why || m.warnings.length) return { measurement };
    const t = await traceProject({ compiler: o.compiler, cwd, project: o.project, config, onProgress: o.onProgress });
    try {
      // Package files are named from their node_modules folder: the same on every machine, and no home directory in the file.
      const all = declarationCounts(t.types).map((d) => ({ ...d, file: short(d.file) }));
      const declarations = all.slice(0, MAX_DECLARATIONS);
      return { measurement, declarations, cutoff: all.length > declarations.length ? declarations[declarations.length - 1].count : undefined };
    } finally {
      t.dispose();
    }
  };
  const info = (sha: string | undefined, dirty: boolean | undefined, r: Awaited<ReturnType<typeof take>>): SnapshotInfo => ({
    ...(o.ref ? { ref: o.ref } : {}),
    ...(sha ? { sha } : {}),
    ...(dirty !== undefined ? { dirty } : {}),
    session: sessionId(),
    takenAt: new Date().toISOString(),
    ...(r.declarations ? { declarations: r.declarations } : {}),
    ...(r.cutoff !== undefined ? { declarationsCutoff: r.cutoff } : {}),
  });
  if (o.ref) {
    return withWorktree(o.cwd, o.ref, async (baseCwd, sha) => {
      const r = await take(baseCwd);
      return { measurement: r.measurement, snapshot: info(sha, false, r) };
    });
  }
  const sha = await git(o.cwd, ["rev-parse", "HEAD"]).catch(() => undefined);
  const dirty = sha ? (await git(o.cwd, ["status", "--porcelain", "--untracked-files=no"]).catch(() => "")) !== "" : undefined;
  const r = await take(o.cwd);
  return { measurement: r.measurement, snapshot: info(sha, dirty, r) };
}
