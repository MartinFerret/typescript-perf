import { cpSync, lstatSync, mkdtempSync, readdirSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * A disposable copy of a project, so typescript-perf can build or patch it without
 * touching the original. node_modules folders are symlinked, .git is skipped.
 */
export function makeTempCopy(root: string): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-copy-"));
  copyTree(root, dir);
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) {
    if (entry === ".git") continue;
    const src = path.join(from, entry);
    const dst = path.join(to, entry);
    const st = lstatSync(src);
    if (entry === "node_modules" && st.isDirectory()) {
      symlinkSync(src, dst, "dir");
    } else if (st.isSymbolicLink()) {
      cpSync(src, dst, { verbatimSymlinks: true });
    } else if (st.isDirectory()) {
      copyTree(src, dst);
    } else {
      cpSync(src, dst);
    }
  }
}

export function makeTempDir(prefix: string): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), `typescript-perf-${prefix}-`));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
