#!/usr/bin/env node
/* Regenerate the images in docs/assets from real runs (maintainers only).

     node scripts/screenshots.mjs <project-dir> [--tsc <path>]

   Runs typescript-perf on the project with colors, turns the terminal output
   into a terminal-looking page and screenshots it with headless Chrome, then
   screenshots the HTML report in light and dark mode. Nothing is drawn by
   hand: the images are the tool's real output. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [project, ...rest] = process.argv.slice(2);
if (!project) {
  console.error("usage: node scripts/screenshots.mjs <project-dir> [--tsc <path>]");
  process.exit(2);
}
const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
if (!CHROME) throw new Error("Chrome or Chromium is needed");
const out = path.join(root, "docs/assets");
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(path.join(os.tmpdir(), "typescript-perf-shots-"));

const COLORS = { 31: "#ff6b6b", 32: "#4ade80", 33: "#facc15", 34: "#60a5fa", 35: "#c084fc", 36: "#22d3ee", 90: "#7d8590" };
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** ANSI SGR (the codes typescript-perf uses) to HTML spans. */
function ansiToHtml(text) {
  const state = { bold: false, dim: false, italic: false, inverse: false, fg: null };
  let html = "";
  for (const part of text.replace(/\x1b\]8;;[^\x07]*\x07/g, "").split(/(\x1b\[[\d;]*m)/)) {
    const m = part.match(/^\x1b\[([\d;]*)m$/);
    if (!m) {
      if (!part) continue;
      const fg = state.fg ? COLORS[state.fg] : "#e6edf3";
      const style = [
        state.inverse ? `background:${fg};color:#0d1117;padding:0 1px;border-radius:2px` : `color:${fg}`,
        state.bold ? "font-weight:700" : "",
        state.dim ? "opacity:.6" : "",
        state.italic ? "font-style:italic" : "",
      ].filter(Boolean);
      html += `<span style="${style.join(";")}">${esc(part)}</span>`;
      continue;
    }
    for (const code of (m[1] || "0").split(";").map(Number)) {
      if (code === 0) Object.assign(state, { bold: false, dim: false, italic: false, inverse: false, fg: null });
      else if (code === 1) state.bold = true;
      else if (code === 2) state.dim = true;
      else if (code === 22) state.bold = state.dim = false;
      else if (code === 3) state.italic = true;
      else if (code === 23) state.italic = false;
      else if (code === 7) state.inverse = true;
      else if (code === 27) state.inverse = false;
      else if (code === 39) state.fg = null;
      else if (COLORS[code]) state.fg = code;
    }
  }
  return html;
}

function shoot(file, png, width, height, scheme = "dark") {
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--blink-settings=preferredColorScheme=${scheme === "dark" ? 0 : 1}`, `--window-size=${width},${height}`, "--force-device-scale-factor=2", `--screenshot=${png}`, `file://${file}`], { stdio: "ignore" });
  console.log(`wrote ${path.relative(root, png)}`);
}

function terminal(name, args, title) {
  const text = execFileSync(process.execPath, [path.join(root, "dist/cli.js"), ...args, ...rest], {
    cwd: project,
    encoding: "utf8",
    env: (({ NO_COLOR: _n, CI: _c, ...env }) => ({ ...env, FORCE_COLOR: "1", COLUMNS: "100" }))(process.env),
    maxBuffer: 64 << 20,
  }).trim();
  const lines = text.split("\n").length;
  const page = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#0b0e14;padding:28px;font-family:-apple-system,system-ui,sans-serif}
    .win{background:#0d1117;border:1px solid #30363d;border-radius:10px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.5)}
    .bar{height:36px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#161b22;border-bottom:1px solid #30363d;color:#7d8590;font-size:13px}
    .dot{width:12px;height:12px;border-radius:50%}
    pre{margin:0;padding:18px 20px;font:13px/1.45 "SF Mono",Menlo,Consolas,monospace;color:#e6edf3;white-space:pre}
  </style><div class="win"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span style="margin-left:10px">${esc(title)}</span></div><pre>${ansiToHtml(text)}</pre></div>`;
  const file = path.join(tmp, `${name}.html`);
  writeFileSync(file, page);
  shoot(file, path.join(out, `${name}.png`), 1010, Math.ceil(lines * 18.9 + 140));
}

terminal("terminal-analyze", [], "$ npx typescript-perf");
terminal("terminal-why", ["why"], "$ npx typescript-perf why");

const report = path.join(tmp, "report.html");
execFileSync(process.execPath, [path.join(root, "dist/cli.js"), "--html-out", report, "--no-open", "--json", ...rest], { cwd: project, stdio: "ignore", env: (({ CI: _c, ...env }) => env)(process.env) });
const height = Math.min(2600, 1500 + (readFileSync(report, "utf8").split("<article").length - 1) * 480);
shoot(report, path.join(out, "report-light.png"), 1080, height, "light");
shoot(report, path.join(out, "report-dark.png"), 1080, height, "dark");
