import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const fixture = (name) => path.join(root, "tests/fixtures", name);
export const TSC = {
  5: path.join(root, "node_modules/ts5/bin/tsc"),
  6: path.join(root, "node_modules/ts6/bin/tsc"),
  7: path.join(root, "node_modules/ts7/bin/tsc"),
};

/** Run the built CLI. Resolves with { code, stdout, stderr }, never rejects. */
export function cli(cwd, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, "dist/cli.js"), ...args], { cwd, env: { ...process.env, NO_COLOR: "1", CI: "1", ...env }, maxBuffer: 64 << 20 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }),
    );
  });
}

export async function json(cwd, args) {
  const r = await cli(cwd, [...args, "--json"]);
  if (!r.stdout.trim().startsWith("{")) throw new Error(`no JSON (exit ${r.code}): ${r.stderr || r.stdout}`);
  return { ...r, report: JSON.parse(r.stdout) };
}

/** A copy of a fixture in the temp folder (node_modules included). */
export function copyFixture(name) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "typescript-perf-it-")));
  cpSync(fixture(name), dir, { recursive: true });
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(JSON.parse(readFileSync(path.join(root, "schema/typescript-perf-v1.schema.json"), "utf8")));
export function assertSchema(assert, report) {
  assert.ok(validate(report), JSON.stringify(validate.errors?.slice(0, 5), null, 2));
}
