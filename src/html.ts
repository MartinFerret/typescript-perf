import { SPEED } from "./constants.js";
import { exampleFor, solutionFor, type Example } from "./examples.js";
import { CHECK_NAMES, comparisonSubtitle, fmtMetric, grewInTypeWork, mb, METRIC_NAMES, notJudged, num, short, signed, signedAbs, SPEED_LABEL, speedOf, time, where, type Speed } from "./format.js";
import { limitText } from "./thresholds.js";
import { fmtPct } from "./stats.js";
import type { BudgetReport, Check, Finding, Measurement, Report, Stat, WhyItem } from "./types.js";

/* The HTML report: one file, no network, light and dark.
   Every page opens with a visual verdict (a gauge, a banner or a big number),
   then what to fix, then what is fine, then the details. Color carries
   meaning only: green good, amber to look at, red bad, blue your code. */

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Escape, show `code` spans as code, make URLs links. */
const rich = (s: string): string =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type Tone = "good" | "warn" | "bad" | "muted" | "accent";
const toneOf = (s: Speed): Tone => (s === "fast" ? "good" : s === "moderate" ? "warn" : "bad");

const ICON = {
  check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  dot: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.5" fill="currentColor"/></svg>',
};

/* ------------------------------------------------------------------ charts */

/** Position of a duration on a log scale from 100 ms to 100 s, in [0, 1]. */
const logPos = (ms: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(ms, 100)) - 2) / 3));

/** Half-circle gauge of the check time, with the fast / moderate / slow zones. */
function gauge(ms: number, after?: number): string {
  const cx = 160;
  const cy = 150;
  const r = 118;
  const pt = (t: number, rr = r) => [cx - rr * Math.cos(Math.PI * t), cy - rr * Math.sin(Math.PI * t)];
  const arc = (t0: number, t1: number) => {
    const [x0, y0] = pt(t0);
    const [x1, y1] = pt(t1);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const a = logPos(SPEED.fastMs);
  const b = logPos(SPEED.slowMs);
  const t = logPos(ms);
  const tone = toneOf(speedOf(ms));
  const tick = (tt: number, label: string) => {
    const [x, y] = pt(tt, r + 24);
    const anchor = tt === 0 ? "start" : tt === 1 ? "end" : "middle";
    const dx = tt === 0 ? -14 : tt === 1 ? 14 : 0;
    const dy = tt === 0 || tt === 1 ? 22 : 4;
    return `<text x="${(x + dx).toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}" class="g-tick">${label}</text>`;
  };
  const [mx, my] = pt(t);
  const ghost = after !== undefined ? pt(logPos(after)) : undefined;
  return `<svg class="gauge" viewBox="0 0 320 182" role="img" aria-label="${esc(`${time(ms)}, ${SPEED_LABEL[speedOf(ms)]}`)}">
    <path d="${arc(0, a)}" class="g-zone good"/><path d="${arc(a, b)}" class="g-zone warn"/><path d="${arc(b, 1)}" class="g-zone bad"/>
    <path d="${arc(0, Math.max(t, 0.004))}" class="g-fill ${tone}"/>
    ${ghost ? `<circle cx="${ghost[0].toFixed(1)}" cy="${ghost[1].toFixed(1)}" r="9" class="g-after"/>` : ""}
    <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="11" class="g-now ${tone}"/>
    ${tick(0, "100ms")}${tick(a, "2s")}${tick(b, "10s")}${tick(1, "100s")}
    <text x="${cx}" y="${cy - 18}" text-anchor="middle" class="g-value">${esc(time(ms))}</text>
    <text x="${cx}" y="${cy + 8}" text-anchor="middle" class="g-label">check time</text>
  </svg>`;
}

/** Dots of each run between min and max. */
function runDots(s: Stat, fmt: (n: number) => string): string {
  if (s.values.length < 2) return "";
  const w = 120;
  const span = s.max - s.min;
  const x = (v: number) => (span ? 6 + ((v - s.min) / span) * (w - 12) : w / 2);
  return `<svg class="dots" viewBox="0 0 ${w} 14" width="${w}" height="14" aria-hidden="true"><line x1="6" y1="7" x2="${w - 6}" y2="7"/>${s.values
    .map((v, i) => `<circle cx="${x(v).toFixed(1)}" cy="7" r="3.5"><title>run ${i + 1}: ${esc(fmt(v))}</title></circle>`)
    .join("")}</svg>`;
}

interface Bar {
  label: string;
  value: number;
  display: string;
  tone?: Tone | "lib";
  note?: string;
}

/** Horizontal bar chart. `sans` for metric names, monospace for files. */
function barChart(rows: Bar[], { max = Math.max(...rows.map((r) => r.value), 1), sans = false } = {}): string {
  return `<div class="bars${sans ? " sans" : ""}">${rows
    .map(
      (r) =>
        `<div class="bar-row"><span class="bar-label" title="${esc(r.label)}"><bdi>${esc(r.label)}</bdi></span><span class="track"><span class="fill ${r.tone ?? "accent"}" style="width:${Math.max(r.value > 0 ? 1 : 0, (r.value / (max || 1)) * 100).toFixed(2)}%"></span></span><span class="bar-value">${esc(r.display)}</span><span class="bar-note">${r.note ?? ""}</span></div>`,
    )
    .join("")}</div>`;
}

interface Tile {
  name: string;
  value: number;
  tone: Tone | "lib";
  sub: string;
}

/** Squarified treemap: each rectangle's area is proportional to its value. */
function treemap(tiles: Tile[], W = 920, H = 340): string {
  const items = tiles.filter((t) => t.value > 0).sort((a, b) => b.value - a.value);
  const total = items.reduce((a, t) => a + t.value, 0);
  if (!total) return "";
  const scale = (W * H) / total;
  const rects: { t: Tile; x: number; y: number; w: number; h: number }[] = [];
  let x = 0;
  let y = 0;
  let w = W;
  let h = H;
  let row: Tile[] = [];
  const worst = (r: Tile[], side: number) => {
    const areas = r.map((t) => t.value * scale);
    const s = areas.reduce((a, b) => a + b, 0);
    return Math.max((side * side * Math.max(...areas)) / (s * s), (s * s) / (side * side * Math.min(...areas)));
  };
  const place = (r: Tile[]) => {
    const s = r.reduce((a, t) => a + t.value * scale, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      for (const t of r) {
        const hh = (t.value * scale) / cw;
        rects.push({ t, x, y: yy, w: cw, h: hh });
        yy += hh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = s / w;
      let xx = x;
      for (const t of r) {
        const ww = (t.value * scale) / rh;
        rects.push({ t, x: xx, y, w: ww, h: rh });
        xx += ww;
      }
      y += rh;
      h -= rh;
    }
  };
  for (const t of items) {
    const side = Math.min(w, h);
    if (!row.length || worst([...row, t], side) <= worst(row, side)) row.push(t);
    else {
      place(row);
      row = [t];
    }
  }
  if (row.length) place(row);
  const cells = rects
    .map(({ t, x, y, w, h }) => {
      const gap = 2;
      const name = t.name.split("/").pop() ?? t.name;
      const fits = w > 74 && h > 30;
      const chars = Math.floor((w - 16) / 7.2);
      const label = fits ? `<text x="${(x + 9).toFixed(1)}" y="${(y + 20).toFixed(1)}" class="tm-name">${esc(name.length > chars ? `${name.slice(0, Math.max(1, chars - 1))}…` : name)}</text>` : "";
      const sub = fits && h > 50 ? `<text x="${(x + 9).toFixed(1)}" y="${(y + 38).toFixed(1)}" class="tm-sub">${esc(t.sub)}</text>` : "";
      return `<g><rect x="${(x + gap / 2).toFixed(1)}" y="${(y + gap / 2).toFixed(1)}" width="${Math.max(0, w - gap).toFixed(1)}" height="${Math.max(0, h - gap).toFixed(1)}" rx="6" class="tm ${t.tone}"><title>${esc(`${t.name}: ${t.sub}`)}</title></rect>${label}${sub}</g>`;
    })
    .join("");
  return `<svg class="treemap" viewBox="0 0 ${W} ${H}" role="img" aria-label="check time per file">${cells}</svg>`;
}

/** Vertical columns, e.g. TypeScript 6 vs 7. */
function columns(cols: { label: string; value: number; display: string; tone: Tone | "lib"; note?: string }[]): string {
  const max = Math.max(...cols.map((c) => c.value), 1);
  return `<div class="cols">${cols
    .map(
      (c) =>
        `<div class="col"><div class="col-track"><div class="col-note">${c.note ?? ""}</div><div class="col-fill ${c.tone}" style="height:${Math.max(2, (c.value / max) * 92).toFixed(1)}%"></div></div><div class="col-value">${esc(c.display)}</div><div class="col-label">${esc(c.label)}</div></div>`,
    )
    .join("")}</div>`;
}

function codeBlock(ex: Example): string {
  let body: string;
  if (ex.lang === "sh") body = `<span class="ctx"><span class="prompt">$ </span>${esc(ex.after)}</span>`;
  else if (ex.before) {
    body = [...ex.before.split("\n").map((l) => `<span class="del">${esc(l)}</span>`), ...ex.after.split("\n").map((l) => `<span class="add">${esc(l)}</span>`)].join("");
  } else {
    const lines = ex.after.split("\n");
    const depth = Math.max(...lines.map((l) => l.match(/^ */)![0].length));
    body = lines.map((l) => (l.match(/^ */)![0].length === depth ? `<span class="add">${esc(l)}</span>` : `<span class="ctx">${esc(l)}</span>`)).join("");
  }
  return `<figure class="code"><figcaption>${esc(ex.file)}</figcaption><pre><code>${body}</code></pre></figure>`;
}

/* ------------------------------------------------------------------ layout */

function header(r: Report, title: string): string {
  const m = r.measurement ?? r.budget?.measurement ?? r.comparison?.head ?? r.ts7?.from.measurement;
  const e = r.environment;
  const dir = (m?.cwd ?? r.why?.cwd ?? "").split(/[\\/]/).filter(Boolean).pop();
  const tsconfig = m?.project ?? r.why?.project ?? "";
  const compiler = r.ts7 ? `TS ${r.ts7.from.compiler.version} vs ${r.ts7.to.compiler.version}` : `TS ${(m?.compiler ?? r.why?.compiler)?.version ?? "?"}`;
  const chips = [tsconfig, compiler, m ? `${m.runs} runs` : "", `${e.cpuModel} · ${e.cpus} CPUs`].filter(Boolean);
  const when = new Date();
  return `<header class="top">
    <div class="brand"><span class="logo" aria-hidden="true">TS</span>typescript-perf<span class="slash">/</span><span>${esc(title)}</span>
      <time datetime="${when.toISOString()}">${esc(when.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}</time></div>
    <h1>${esc(dir ?? tsconfig)}</h1>
    <div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("")}</div>
  </header>`;
}

const gainOf = (f: Finding): number | undefined => {
  const b = f.verification.before?.checkTimeMs.median;
  const a = f.verification.after?.checkTimeMs.median;
  return b && a !== undefined ? ((a - b) / b) * 100 : undefined;
};

function stat(value: string, label: string, tone: Tone | "plain" = "plain"): string {
  return `<div class="stat ${tone}"><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>`;
}

/* ----------------------------------------------------------------- analyze */

function fixCard(f: Finding, i: number): string {
  const v = f.verification;
  const g = gainOf(f);
  const b = v.before?.checkTimeMs;
  const a = v.after?.checkTimeMs;
  const tone: Tone = v.status === "verified" ? (f.severity === "high" ? "bad" : "warn") : v.status === "rejected" ? "muted" : "warn";
  const side =
    v.status === "verified" && g !== undefined
      ? `<div class="gain good"><div class="gain-value">${signed(g)}</div><div class="gain-label">check time</div></div>`
      : `<div class="gain ${v.status === "rejected" ? "bad" : "warn"}"><div class="gain-tag">${v.status === "rejected" ? "Rejected" : "To review"}</div></div>`;
  const impact =
    b && a
      ? barChart(
          [
            { label: "Now", value: b.median, display: time(b.median), tone: "lib" },
            { label: "With the fix", value: a.median, display: time(a.median), tone: "good" },
          ],
          { sans: true },
        )
      : "";
  const proof =
    v.status === "verified"
      ? `<p class="proof good">${ICON.check}<span>Verified on this project: applied, measured again over ${a?.values.length ?? "?"} runs, every run faster, compiler errors identical.</span></p>`
      : `<p class="proof ${v.status === "rejected" ? "bad" : "warn"}">${v.status === "rejected" ? ICON.cross : ICON.dot}<span>${rich(cap(v.detail))}.</span></p>`;
  return `<article class="card fix ${tone}" id="${esc(f.id)}">
    <div class="fix-main">
      <div class="fix-index">${String(i + 1).padStart(2, "0")}</div>
      <h3>${rich(f.title)}</h3>
      <p class="fix-what">${rich(f.fix)}</p>
      ${codeBlock(solutionFor(f))}
      ${impact}
      ${proof}
      <details><summary>Why it is slow, and the evidence</summary><p>${rich(f.why)}</p><ul>${f.evidence.map((e) => `<li>${rich(e)}</li>`).join("")}</ul>
      <p><a href="${esc(f.docs)}" target="_blank" rel="noopener">How this is detected and fixed →</a></p></details>
    </div>
    ${side}
  </article>`;
}

function fineGrid(checks: Check[]): string {
  const ok = checks.filter((c) => c.status === "passed");
  const na = checks.filter((c) => c.status === "not-applicable");
  if (!ok.length && !na.length) return "";
  const tile = (c: Check, tone: "good" | "muted") =>
    `<div class="fine ${tone}"><span class="fine-icon">${tone === "good" ? ICON.check : ICON.dot}</span><div><div class="fine-name">${esc(CHECK_NAMES[c.id] ?? c.id)}</div><div class="fine-detail">${rich(cap(c.detail))}</div></div></div>`;
  return `<section><div class="section-head"><h2>Already fine</h2><span class="count good">${ok.length}</span></div>
    <div class="fine-grid">${ok.map((c) => tile(c, "good")).join("")}</div>
    ${na.length ? `<details class="na"><summary>${na.length} check${na.length > 1 ? "s" : ""} did not apply to this project</summary><div class="fine-grid">${na.map((c) => tile(c, "muted")).join("")}</div></details>` : ""}
  </section>`;
}

function numbers(m: Measurement): string {
  const t = m.total;
  const range = (s: Stat | undefined, f: (n: number) => string) => (!s ? "" : s.values.length < 2 ? "1 run" : s.min === s.max ? "same in every run" : `${f(s.min)} – ${f(s.max)}`);
  const tile = (k: string, v: string, s: string, dots = "") => `<div class="num"><div class="num-label">${k}</div><div class="num-value">${v}</div><div class="num-sub">${esc(s)}</div>${dots}</div>`;
  const tiles = [tile("Check time", time(t.checkTimeMs.median), range(t.checkTimeMs, time), runDots(t.checkTimeMs, time))];
  if (t.instantiations) tiles.push(tile("Instantiations", num(t.instantiations.median), range(t.instantiations, num)));
  if (t.types) tiles.push(tile("Types", num(t.types.median), range(t.types, num)));
  if (t.memoryMB) tiles.push(tile("Memory", mb(t.memoryMB.median), "reported by the compiler"));
  if (t.files) tiles.push(tile("Files", num(t.files.median), t.totalTimeMs ? `total time ${time(t.totalTimeMs.median)}` : ""));
  const per = m.projects?.length
    ? `<h3 class="minor">Per project</h3>${barChart(m.projects.map((p) => ({ label: p.project, value: p.checkTimeMs.median, display: time(p.checkTimeMs.median) })))}`
    : "";
  const notes = [
    `Median of ${m.runs} runs${m.warmup ? " after a discarded warm-up run" : ""}.`,
    m.stability.counters === "identical" ? "Counters identical in every run." : `Counters varied up to ${fmtPct(m.stability.counterSpreadPct)}.`,
    m.compiler.major < 7 ? "This compiler reports times in 10 ms steps." : "",
  ].filter(Boolean);
  return `<section><div class="section-head"><h2>Numbers</h2></div><div class="nums">${tiles.join("")}</div><p class="note">${notes.join(" ")}</p>${per}</section>`;
}

function analyzeBody(r: Report): string {
  const m = r.measurement!;
  const findings = r.findings ?? [];
  const checks = r.checks ?? [];
  if (m.warnings.length) {
    return `<section class="banner bad"><div class="banner-title">No type-check happened</div>${m.warnings.map((w) => `<p>${rich(w)}</p>`).join("")}</section>${numbers(m)}`;
  }
  const verified = findings.filter((f) => f.verification.status === "verified");
  const best = verified.reduce<Finding | undefined>((acc, f) => (acc && (gainOf(acc) ?? 0) <= (gainOf(f) ?? 0) ? acc : f), undefined);
  const after = best?.verification.after?.checkTimeMs.median;
  const ms = m.total.checkTimeMs.median;
  const speed = speedOf(ms);
  const fine = checks.filter((c) => c.status === "passed").length;
  const headline = best
    ? `<p class="lead">One change brings it to <strong>${time(after!)}</strong>.</p>`
    : findings.length
      ? `<p class="lead">${findings.length} thing${findings.length > 1 ? "s" : ""} to review below.</p>`
      : `<p class="lead">Nothing to fix. Every check came back clean.</p>`;
  const hero = `<section class="hero">
    <div class="hero-gauge">${gauge(ms, after)}</div>
    <div class="hero-text">
      <div class="verdict ${toneOf(speed)}">${SPEED_LABEL[speed]}</div>
      ${headline}
      <div class="stats">
        ${stat(String(findings.length), "to fix", !findings.length ? "good" : findings.some((f) => f.severity === "high") ? "bad" : "warn")}
        ${stat(best ? signed(gainOf(best)!) : "—", "best verified gain", best ? "good" : "plain")}
        ${stat(String(fine), "already fine", "good")}
      </div>
      <p class="legend"><span class="key now"></span>now${after !== undefined ? '<span class="key after"></span>with the fix' : ""}<span class="sep"></span>fast under 2 s · slow over 10 s</p>
    </div>
  </section>`;
  const fixes = findings.length
    ? `<section><div class="section-head"><h2>To fix</h2><span class="count ${findings.some((f) => f.severity === "high") ? "bad" : "warn"}">${findings.length}</span></div>${findings.map(fixCard).join("")}
       ${verified.length > 1 ? '<p class="note">Each fix was measured on its own: the gains overlap and do not add up.</p>' : ""}</section>`
    : "";
  return `${hero}${fixes}${fineGrid(checks)}${numbers(m)}`;
}

/* --------------------------------------------------------------------- why */

function patternCard(p: WhyItem, i: number): string {
  return `<article class="card fix bad">
    <div class="fix-main">
      <div class="fix-index">${String(i + 1).padStart(2, "0")}</div>
      <h3>${rich(p.what)}</h3>
      ${p.where ? `<p class="loc"><code>${esc(where(p.where.file, p.where.line))}</code></p>` : ""}
      ${p.fix ? `<p class="fix-what">${rich(p.fix)}</p>` : ""}
      ${p.pattern ? codeBlock(exampleFor(p.pattern)) : ""}
      <details><summary>Why it is slow, and what the trace shows</summary>${p.why ? `<p>${rich(p.why)}</p>` : ""}<ul>${p.evidence.map((e) => `<li>${rich(e)}</li>`).join("")}</ul>
      ${p.docs ? `<p><a href="${esc(p.docs)}" target="_blank" rel="noopener">How this is detected and fixed →</a></p>` : ""}</details>
    </div>
    <div class="gain bad"><div class="gain-tag">Proven</div></div>
  </article>`;
}

function whyBody(r: Report): string {
  const w = r.why!;
  const total = w.totalCheckMs || 1;
  const isLib = (f: string) => /node_modules/.test(f);
  const own = w.topFiles.filter((f) => !isLib(f.file)).reduce((a, f) => a + f.checkMs, 0);
  const lib = w.topFiles.filter((f) => isLib(f.file)).reduce((a, f) => a + f.checkMs, 0);
  const ownPct = Math.round((own / total) * 100);
  const libPct = Math.round((lib / total) * 100);
  const hot = w.topFiles.filter((f) => !isLib(f.file) && f.checkMs / total >= 0.1);
  const hero = `<section class="hero why">
    <div class="hero-text wide">
      <div class="big">${esc(time(w.totalCheckMs))}<span class="big-unit">of check time${w.checkers > 1 ? `, ${w.checkers} parallel checkers` : ""}</span></div>
      <div class="split" role="img" aria-label="${ownPct}% your code, ${libPct}% libraries"><span class="own" style="width:${ownPct}%"><b>${ownPct}%</b></span><span class="lib" style="width:${libPct}%"><b>${libPct}%</b></span></div>
      <p class="legend"><span class="key own"></span>your code<span class="key lib"></span>libraries and lib files<span class="key hot"></span>a file over 10% of the time</p>
      <div class="stats">
        ${stat(String(w.patterns.length), "proven causes", w.patterns.length ? "bad" : "good")}
        ${stat(String(hot.length), "hot files", hot.length ? "warn" : "good")}
        ${stat(String(w.duplicates.length), "duplicate packages", w.duplicates.length ? "warn" : "good")}
      </div>
    </div>
  </section>`;
  const map = treemap(
    w.topFiles.slice(0, 30).map((f) => ({
      name: short(f.file),
      value: f.checkMs,
      tone: isLib(f.file) ? "lib" : f.checkMs / total >= 0.1 ? "bad" : "accent",
      sub: `${time(f.checkMs)} · ${Math.round((f.checkMs / total) * 1000) / 10}%`,
    })),
  );
  const causes = w.patterns.length
    ? `<section><div class="section-head"><h2>To fix</h2><span class="count bad">${w.patterns.length}</span></div>${w.patterns.map(patternCard).join("")}</section>`
    : `<section class="banner good"><div class="banner-title">${ICON.check} No known costly pattern</div><p>A pattern is reported only when the trace shows its cost, in time or in types created.</p></section>`;
  const hmax = Math.max(...w.instantiationHotSpots.slice(0, 10).map((h) => h.count), 1);
  return `${hero}${causes}
  <section><div class="section-head"><h2>Where the time goes</h2></div>${map}<p class="note">Each rectangle is a file. Its area is its check time. Hover for details.</p></section>
  <section><div class="section-head"><h2>Types created per declaration</h2></div>${barChart(
    w.instantiationHotSpots.slice(0, 10).map((h) => ({ label: h.name, value: h.count, display: num(h.count), tone: isLib(h.file) ? "lib" : "accent", note: esc(where(h.file.split(/[\\/]/).pop() ?? h.file, h.line)) })),
    { max: hmax },
  )}</section>
  ${w.topExpressions.length ? `<section><details><summary>Slowest expressions</summary><table>${w.topExpressions.slice(0, 12).map((e) => `<tr><td class="r">${time(e.checkMs)}</td><td><code>${esc(where(short(e.file), e.line, e.column))}</code></td></tr>`).join("")}</table></details></section>` : ""}
  ${w.duplicates.length ? `<section><div class="section-head"><h2>Duplicate packages</h2></div><ul class="plain">${w.duplicates.map((d) => `<li><strong>${esc(d.name)}</strong> <span class="muted">${esc(d.instances.map((i) => `${i.version ?? "?"} at ${i.path}`).join(", "))}</span></li>`).join("")}</ul></section>` : ""}`;
}

/* ----------------------------------------------------------------- compare */

function compareBody(r: Report): string {
  const c = r.comparison!;
  const failed = c.failures.length > 0 || (r.budget && !r.budget.passed);
  const worse = c.source === "snapshots" ? (grewInTypeWork(c) ? [true] : []) : c.deltas.filter((d) => !d.withinNoise && d.delta > 0);
  const tone: Tone = failed ? "bad" : worse.length ? "warn" : "good";
  const title = failed ? "Failed" : worse.length ? (c.source === "snapshots" ? "More type-level work" : "Slower") : "No regression";
  const reasons = [...c.failures, ...(r.budget && !r.budget.passed ? r.budget.results.filter((x) => x.status === "fail").map((x) => x.message) : [])];
  const banner = `<section class="banner ${tone}">
    <div class="banner-title">${failed ? ICON.cross : worse.length ? ICON.dot : ICON.check} ${title}</div>
    <p>${esc(comparisonSubtitle(c))}</p>
    ${reasons.map((x) => `<p class="reason">${esc(cap(x))}</p>`).join("")}
    ${(c.warnings ?? []).map((x) => `<p class="reason">${esc(x)}</p>`).join("")}
  </section>`;
  const tiles = c.deltas
    .map((d) => {
      const f = fmtMetric(d.metric);
      const t: Tone = d.delta === 0 || d.withinNoise || notJudged(c, d) ? "muted" : d.delta > 0 ? "bad" : "good";
      const chip = d.delta === 0 ? "same" : notJudged(c, d) ? `${signed(d.deltaPct)} · ${notJudged(c, d)}` : d.withinNoise ? "noise" : `${d.delta > 0 ? "▲" : "▼"} ${signed(d.deltaPct)} (${signedAbs(d.metric, d.delta)})`;
      return `<div class="delta ${t}"><div class="num-label">${METRIC_NAMES[d.metric] ?? d.metric}</div><div class="num-value">${f(d.head.median)}</div><div class="delta-row"><span class="muted">was ${f(d.base.median)}</span><span class="pill ${t}">${chip}</span></div></div>`;
    })
    .join("");
  const limits = !c.thresholds?.length
    ? ""
    : `<section><div class="section-head"><h2>Limits</h2></div><table>${c.thresholds
        .map((t) => `<tr><td>${t.status === "fail" ? ICON.cross : t.status === "skipped" ? ICON.dot : ICON.check}</td><td><strong>${esc(METRIC_NAMES[t.metric] ?? t.metric)}</strong></td><td class="r">${esc(limitText(t))}</td><td>${esc(cap(t.reason))}</td></tr>`)
        .join("")}</table><p class="note">Set with --fail-on. A metric with two limits fails only above both.</p></section>`;
  const amax = Math.max(...(c.attribution ?? []).map((a) => Math.abs(a.delta)), 1);
  const mixed = (c.attribution ?? []).some((a) => a.delta > 0) && (c.attribution ?? []).some((a) => a.delta < 0);
  const attribution = !c.attribution?.length
    ? ""
    : !mixed
      ? `<section><div class="section-head"><h2>What changed</h2></div>${barChart(
          c.attribution.slice(0, 12).map((a) => ({ label: a.name, value: Math.abs(a.delta), display: `${a.delta > 0 ? "+" : "−"}${num(Math.abs(a.delta))}`, tone: a.delta > 0 ? "bad" : "good", note: esc(where(a.file.split(/[\\/]/).pop() ?? a.file, a.line)) })),
        )}<p class="note">Types created per declaration, this tree minus base.</p></section>`
      : `<section><div class="section-head"><h2>What changed</h2></div><div class="diverge">${c.attribution
        .slice(0, 12)
        .map(
          (a) =>
            `<div class="dv-row"><span class="dv-left">${a.delta < 0 ? `<span class="dv-bar good" style="width:${((Math.abs(a.delta) / amax) * 100).toFixed(1)}%"></span>` : ""}</span><span class="dv-label"><b>${esc(a.name)}</b><span class="muted">${esc(where(a.file, a.line))}</span></span><span class="dv-right">${a.delta > 0 ? `<span class="dv-bar bad" style="width:${((a.delta / amax) * 100).toFixed(1)}%"></span>` : ""}</span><span class="dv-value ${a.delta > 0 ? "bad" : "good"}-text">${a.delta > 0 ? "+" : "−"}${num(Math.abs(a.delta))}</span></div>`,
        )
        .join("")}</div><p class="note">Types created per declaration, this tree minus base. Red: more work, green: less.</p></section>`;
  return `${banner}<section><div class="section-head"><h2>Metrics</h2></div><div class="deltas">${tiles}</div>
    <p class="note">A change counts only when it is larger than the run-to-run spread on both sides.</p></section>${limits}${attribution}${r.budget ? budgetSection(r.budget) : ""}`;
}

/* ------------------------------------------------------------------ budget */

function budgetSection(b: BudgetReport, hero = false): string {
  const rows = b.results.map((x) => {
    const f = fmtMetric(x.metric);
    const used = x.max ? (x.actual / x.max) * 100 : 0;
    return { label: METRIC_NAMES[x.metric] ?? x.metric, value: Math.min(used, 100), display: `${f(x.actual)} / ${f(x.max)}`, tone: (x.status === "fail" ? "bad" : used > 90 ? "warn" : "good") as Tone, note: `${Math.round(used)}%` };
  });
  const banner = hero
    ? `<section class="banner ${b.passed ? "good" : "bad"}"><div class="banner-title">${b.passed ? ICON.check : ICON.cross} ${b.passed ? "Within budget" : "Over budget"}</div>
       <p>${esc(b.configPath.split(/[\\/]/).pop())}</p>${b.results.filter((x) => x.status === "fail").map((x) => `<p class="reason">${esc(x.message)}</p>`).join("")}</section>`
    : "";
  return `${banner}<section><div class="section-head"><h2>Budget</h2>${hero ? "" : `<span class="count ${b.passed ? "good" : "bad"}">${b.passed ? "passed" : "exceeded"}</span>`}</div>${barChart(rows, { max: 100, sans: true }).replace('class="bars sans"', 'class="bars sans wide"')}</section>`;
}

/* --------------------------------------------------------------------- ts7 */

function ts7Body(r: Report): string {
  const t = r.ts7!;
  const fromBlocked = t.from.measurement.warnings.length > 0;
  const toBlocked = t.to.measurement.warnings.length > 0;
  const a = t.from.measurement.total.checkTimeMs.median;
  const b = t.to.measurement.total.checkTimeMs.median;
  const ratio = !fromBlocked && !toBlocked && b > 0 ? Math.round((a / b) * 10) / 10 : undefined;
  const newErrors = t.diagnostics.added.length;
  const ready = !toBlocked && !t.config.removed.length && !newErrors;
  const hero = `<section class="hero why">
    <div class="hero-text wide">
      <div class="big ${ratio ? "good-text" : ""}">${ratio ? `${ratio}×` : "n/a"}<span class="big-unit">${ratio ? `faster with TypeScript ${esc(t.to.compiler.version)}` : "not comparable: one compiler stopped on tsconfig errors"}</span></div>
      <div class="stats">
        ${stat(ready ? ICON.check : ICON.cross, ready ? "ready to switch" : "changes needed", ready ? "good" : "warn")}
        ${stat(String(t.config.removed.length), "tsconfig options to change", t.config.removed.length ? "bad" : "good")}
        ${stat(String(newErrors), "new errors", newErrors ? "bad" : "good")}
      </div>
    </div>
  </section>`;
  const cols: { label: string; value: number; display: string; tone: Tone | "lib"; note?: string }[] = [];
  if (!fromBlocked) cols.push({ label: `TypeScript ${t.from.compiler.version}`, value: a, display: time(a), tone: "lib" });
  if (!toBlocked) cols.push({ label: `TypeScript ${t.to.compiler.version}`, value: b, display: time(b), tone: "good", note: ratio ? `${ratio}×` : "" });
  if (t.singleThreaded && !t.singleThreaded.warnings.length) {
    const v = t.singleThreaded.total.checkTimeMs.median;
    cols.push({ label: "7, one thread", value: v, display: time(v), tone: "accent", note: !fromBlocked && v ? `${Math.round((a / v) * 10) / 10}×` : "" });
  }
  for (const c of t.checkers ?? []) cols.push({ label: `7, --checkers ${c.value}`, value: c.checkTimeMs.median, display: time(c.checkTimeMs.median), tone: "accent", note: !fromBlocked && c.checkTimeMs.median ? `${Math.round((a / c.checkTimeMs.median) * 10) / 10}×` : "" });
  const list = (title: string, items: string[], tone: Tone) =>
    items.length ? `<section><div class="section-head"><h2>${esc(title)}</h2><span class="count ${tone}">${items.length}</span></div><ul class="plain">${items.map((i) => `<li>${rich(i)}</li>`).join("")}</ul></section>` : "";
  const warn = (t.warnings ?? []).length
    ? `<section class="banner warn"><div class="banner-title">${ICON.dot} Noisy measurements</div>${(t.warnings ?? []).map((w) => `<p class="reason">${esc(w.replace(/^Warning: (.)/, (_m: string, c: string) => c.toUpperCase()))}</p>`).join("")}</section>`
    : "";
  return `${hero}${warn}${cols.length ? `<section><div class="section-head"><h2>Check time</h2></div>${columns(cols)}</section>` : ""}
    ${list("tsconfig options to change", t.config.removed, "bad")}
    ${list("New errors with TypeScript 7", t.diagnostics.added.map((d) => d.split("\n")[0]), "bad")}
    ${list(`Deprecated in TypeScript ${t.from.compiler.version}`, t.config.deprecated, "warn")}
    <section><div class="section-head"><h2>Summary</h2></div><ul class="plain">${t.summary.filter((s) => !(t.warnings ?? []).includes(s)).map((s) => `<li>${rich(s)}</li>`).join("")}</ul></section>`;
}

/* -------------------------------------------------------------------- page */

const CSS = `
:root{--bg:#fff;--panel:#f3f4f6;--ink:#0a0c10;--muted:#5d6472;--line:#e3e5ea;--good:#0b9b55;--warn:#e07400;--bad:#e1322b;--accent:#2563eb;--lib:#c2c7d0;--on:#fff;--code:#f3f4f6}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--panel:#141518;--ink:#f6f7f9;--muted:#9aa0ab;--line:#26282d;--good:#2fd47e;--warn:#ffa630;--bad:#ff5a52;--accent:#5d9cff;--lib:#3a3e46;--on:#09090b;--code:#141518}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif;-webkit-font-smoothing:antialiased}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
p code,li code,h3 code,.fix-what code{background:var(--panel);padding:1px 6px;border-radius:5px}
a{color:var(--accent);text-decoration:none;font-weight:500}a:hover{text-decoration:underline}
.page{max-width:960px;margin:0 auto;padding:36px 24px 80px}
.good-text{color:var(--good)}.bad-text{color:var(--bad)}.warn-text{color:var(--warn)}.muted{color:var(--muted)}
/* header */
.brand{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700}
.brand time{margin-left:auto;font-weight:400;color:var(--muted)}.slash{color:var(--lib)}.brand span:last-of-type{color:var(--muted);font-weight:500}
.logo{width:24px;height:24px;border-radius:6px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-size:10px;font-weight:800}
h1{font-size:44px;line-height:1.05;font-weight:850;letter-spacing:-.035em;margin:22px 0 14px;word-break:break-word}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{font-size:12.5px;padding:3px 10px;border-radius:999px;background:var(--panel);color:var(--muted);font-weight:500}
/* hero */
.hero{display:grid;grid-template-columns:340px 1fr;gap:36px;align-items:center;margin-top:36px;padding:30px 34px;border-radius:22px;background:var(--panel)}
.hero.why{grid-template-columns:1fr}
.gauge{width:100%;height:auto;display:block}
.g-zone{fill:none;stroke-width:22;stroke-linecap:butt;opacity:.3}.g-zone.good{stroke:var(--good)}.g-zone.warn{stroke:var(--warn)}.g-zone.bad{stroke:var(--bad)}
.g-fill{fill:none;stroke-width:22;stroke-linecap:round}.g-fill.good{stroke:var(--good)}.g-fill.warn{stroke:var(--warn)}.g-fill.bad{stroke:var(--bad)}
.g-now{stroke:var(--panel);stroke-width:5;fill:var(--ink)}
.g-after{fill:var(--good);stroke:var(--panel);stroke-width:4;opacity:.95}
.g-tick{font-size:11px;fill:var(--muted);font-weight:600}
.g-value{font-size:40px;font-weight:850;fill:var(--ink);letter-spacing:-.03em;font-variant-numeric:tabular-nums}.g-label{font-size:13px;fill:var(--muted);font-weight:500}
.verdict{display:inline-block;font-size:13px;font-weight:800;letter-spacing:.02em;padding:6px 14px;border-radius:8px;color:var(--on)}
.verdict.good{background:var(--good)}.verdict.warn{background:var(--warn)}.verdict.bad{background:var(--bad)}
.lead{font-size:22px;line-height:1.3;font-weight:650;margin:14px 0 22px;letter-spacing:-.01em}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.stat{background:var(--bg);border-radius:14px;padding:14px 16px}
.stat-value{font-size:30px;font-weight:850;letter-spacing:-.02em;line-height:1.1;font-variant-numeric:tabular-nums}.stat-value svg{width:30px;height:30px;display:block}
.stat-label{font-size:12.5px;color:var(--muted);margin-top:4px;font-weight:500}
.stat.good .stat-value{color:var(--good)}.stat.warn .stat-value{color:var(--warn)}.stat.bad .stat-value{color:var(--bad)}
.legend{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;font-size:12px;color:var(--muted);margin:16px 0 0}
.key{display:inline-block;width:10px;height:10px;border-radius:50%;margin-left:6px}.key:first-child{margin-left:0}
.key.now{background:var(--ink)}.key.after{background:var(--good)}.key.own{background:var(--accent);border-radius:3px}.key.lib{background:var(--lib);border-radius:3px}.key.hot{background:var(--bad);border-radius:3px}
.legend .sep{width:1px;height:12px;background:var(--line);margin:0 6px}
.big{font-size:64px;line-height:1;font-weight:850;letter-spacing:-.04em;font-variant-numeric:tabular-nums;display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 14px}
.big-unit{font-size:16px;font-weight:600;letter-spacing:0;color:var(--muted)}
.split{display:flex;height:34px;border-radius:9px;overflow:hidden;margin:26px 0 0;background:var(--line)}
.split span{display:flex;align-items:center;padding:0 10px;color:#fff;font-size:13px;min-width:0;overflow:hidden}.split .own{background:var(--accent)}.split .lib{background:var(--lib);color:var(--ink)}
.hero .stats{margin-top:22px}
/* sections */
section{margin-top:52px}.section-head{display:flex;align-items:center;gap:10px;margin-bottom:16px}
h2{font-size:22px;font-weight:800;letter-spacing:-.02em;margin:0}
.count{font-size:13px;font-weight:800;min-width:26px;height:26px;padding:0 8px;border-radius:999px;display:inline-grid;place-items:center;color:var(--on)}
.count.good{background:var(--good)}.count.warn{background:var(--warn)}.count.bad{background:var(--bad)}
.note{color:var(--muted);font-size:13px;margin:12px 0 0}
h3.minor{font-size:14px;margin:26px 0 10px}
/* fix cards */
.card{display:grid;grid-template-columns:1fr 150px;gap:26px;padding:26px 28px;border-radius:18px;background:var(--panel);margin-bottom:14px;border-left:6px solid var(--line)}
.card.bad{border-left-color:var(--bad)}.card.warn{border-left-color:var(--warn)}.card.muted{border-left-color:var(--lib)}
.fix-main{min-width:0}.fix-index{font-size:12px;font-weight:800;color:var(--muted);letter-spacing:.05em}
.card h3{font-size:19px;line-height:1.3;font-weight:750;letter-spacing:-.01em;margin:4px 0 8px}
.fix-what{margin:0 0 14px;font-size:15px}.loc{margin:0 0 10px}
.gain{text-align:right}.gain-value{font-size:44px;font-weight:850;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}.gain-label{font-size:12.5px;color:var(--muted);margin-top:6px;font-weight:600}
.gain.good .gain-value{color:var(--good)}
.gain-tag{display:inline-block;font-size:12px;font-weight:800;padding:5px 12px;border-radius:8px;color:var(--on)}
.gain.warn .gain-tag{background:var(--warn)}.gain.bad .gain-tag{background:var(--bad)}
.code{margin:0;border-radius:12px;overflow:hidden;background:var(--bg)}.code figcaption{font:600 12px ui-monospace,Menlo,monospace;color:var(--muted);padding:10px 16px 0}
.code pre{margin:0;padding:8px 0 12px;overflow-x:auto}.code code span{display:block;padding:1px 16px;white-space:pre}
.code .add{background:color-mix(in srgb,var(--good) 16%,transparent);font-weight:600}.code .add::before{content:"+ ";color:var(--good);font-weight:800}
.code .del{background:color-mix(in srgb,var(--bad) 14%,transparent)}.code .del::before{content:"- ";color:var(--bad);font-weight:800}
.code .ctx{color:var(--muted)}.code .ctx::before{content:"  "}.prompt{color:var(--muted)}
.card .bars{margin-top:16px}
.proof{display:flex;gap:8px;align-items:flex-start;font-size:13.5px;margin:16px 0 0;font-weight:500}.proof svg{width:16px;height:16px;flex:none;margin-top:2px}
.proof.good svg{color:var(--good)}.proof.warn svg{color:var(--warn)}.proof.bad svg{color:var(--bad)}
details{margin-top:14px}summary{cursor:pointer;color:var(--muted);font-size:13.5px;font-weight:600;user-select:none}summary:hover{color:var(--ink)}
details>*:not(summary){margin-top:10px}details ul{padding-left:18px;margin-bottom:0}details li,details p{font-size:14px}
/* already fine */
.fine-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}
.fine{display:flex;gap:12px;padding:16px;border-radius:14px;background:var(--panel)}
.fine-icon{width:26px;height:26px;border-radius:50%;flex:none;display:grid;place-items:center;color:var(--on)}.fine-icon svg{width:15px;height:15px}
.fine.good .fine-icon{background:var(--good)}.fine.muted .fine-icon{background:var(--lib)}
.fine-name{font-weight:750;font-size:14.5px}.fine-detail{color:var(--muted);font-size:13px;margin-top:2px}
details.na summary{margin-top:14px}
/* numbers */
.nums{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.num,.delta{padding:16px 18px;border-radius:14px;background:var(--panel)}
.num-label{font-size:12.5px;color:var(--muted);font-weight:600}.num-value{font-size:26px;font-weight:800;letter-spacing:-.02em;margin:2px 0;font-variant-numeric:tabular-nums}.num-sub{font-size:12px;color:var(--muted)}
.dots{display:block;margin-top:10px}.dots line{stroke:var(--line);stroke-width:2}.dots circle{fill:var(--ink)}
/* bars */
.bars{display:grid;gap:9px}.bar-row{display:grid;grid-template-columns:minmax(0,26%) 1fr 90px 130px;gap:14px;align-items:center;font-size:13.5px}
.bar-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left;font-family:ui-monospace,Menlo,monospace;font-size:12.5px}
.bars.sans .bar-label{font-family:inherit;font-size:13.5px;direction:ltr;font-weight:600}
.track{height:14px;border-radius:5px;background:color-mix(in srgb,var(--lib) 30%,transparent);overflow:hidden}.fill{display:block;height:100%;border-radius:5px}
.fill.accent{background:var(--accent)}.fill.lib{background:var(--lib)}.fill.good{background:var(--good)}.fill.warn{background:var(--warn)}.fill.bad{background:var(--bad)}
.bar-value{text-align:right;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}.bar-note{color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card .bar-row{grid-template-columns:110px 1fr 80px 0}.bars.wide .bar-row{grid-template-columns:minmax(0,22%) 1fr 160px 50px}
/* treemap */
.treemap{width:100%;height:auto;display:block;border-radius:14px}
.tm.accent{fill:var(--accent)}.tm.bad{fill:var(--bad)}.tm.lib{fill:var(--lib)}.tm.good{fill:var(--good)}
.tm-name{font:700 12.5px ui-monospace,Menlo,monospace;fill:#fff;pointer-events:none}.tm-sub{font:500 11.5px -apple-system,system-ui,sans-serif;fill:#fff;opacity:.85;pointer-events:none}
g:has(.tm.lib) .tm-name,g:has(.tm.lib) .tm-sub{fill:var(--ink)}
/* banners */
.banner{margin-top:36px;padding:28px 32px;border-radius:22px;color:var(--on)}
.banner.good{background:var(--good)}.banner.warn{background:var(--warn)}.banner.bad{background:var(--bad)}
.banner-title{display:flex;align-items:center;gap:12px;font-size:40px;font-weight:850;letter-spacing:-.03em;line-height:1.1}.banner-title svg{width:36px;height:36px}
.banner p{margin:10px 0 0;font-size:15px;opacity:.92}.banner .reason{font-weight:700;opacity:1;font-size:16px}
/* compare */
.deltas{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.delta-row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;margin-top:4px}
.pill{font-size:12px;font-weight:800;padding:2px 9px;border-radius:999px;white-space:nowrap}
.pill.bad{background:var(--bad);color:var(--on)}.pill.good{background:var(--good);color:var(--on)}.pill.muted{background:var(--line);color:var(--muted)}
.diverge{display:grid;gap:8px}.dv-row{display:grid;grid-template-columns:1fr minmax(160px,34%) 1fr 70px;gap:12px;align-items:center;font-size:13px}
.dv-left{display:flex;justify-content:flex-end}.dv-bar{display:block;height:14px;border-radius:5px}.dv-bar.bad{background:var(--bad)}.dv-bar.good{background:var(--good)}
.dv-label{display:flex;flex-direction:column;text-align:center;line-height:1.25;min-width:0}.dv-label b{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dv-label .muted{font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dv-value{text-align:right;font-weight:800;font-variant-numeric:tabular-nums}
/* columns */
.cols{display:flex;gap:16px;align-items:flex-end;height:300px;padding:10px 4px 0}
.col{flex:1;display:flex;flex-direction:column;align-items:center;height:100%;min-width:0}
.col-note{height:24px;font-weight:850;color:var(--good);font-size:15px;text-align:center}
.col-track{flex:1;width:100%;max-width:96px;display:flex;flex-direction:column;justify-content:flex-end}.col-fill{width:100%;border-radius:10px 10px 4px 4px}
.col-fill.lib{background:var(--lib)}.col-fill.good{background:var(--good)}.col-fill.accent{background:var(--accent);opacity:.75}
.col-value{font-weight:800;font-size:15px;margin-top:10px;font-variant-numeric:tabular-nums}.col-label{font-size:12px;color:var(--muted);text-align:center;margin-top:2px;font-weight:600}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:8px 0;border-top:1px solid var(--line)}.r{text-align:right;padding-right:16px;font-weight:700;font-variant-numeric:tabular-nums;width:90px}
.plain{padding-left:20px;margin:0}.plain li{margin:6px 0}
footer{margin-top:64px;padding-top:20px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px;display:flex;gap:18px;flex-wrap:wrap;align-items:center}
button{font:inherit;font-weight:600;color:var(--accent);background:none;border:0;padding:0;cursor:pointer}button:hover{text-decoration:underline}
@media (max-width:720px){
  .page{padding:24px 16px 56px}h1{font-size:32px}
  .hero{grid-template-columns:1fr;padding:22px 20px;gap:12px}.hero-gauge{max-width:320px;margin:0 auto;width:100%}
  .lead{font-size:19px}.stats{gap:8px}.stat{padding:12px}.stat-value{font-size:24px}
  .big{font-size:46px}
  .card{grid-template-columns:1fr;gap:12px;padding:20px}.gain{text-align:left;order:-1}.gain-value{font-size:34px}
  .bar-row{grid-template-columns:1fr 90px}.bar-label{grid-column:1/-1}.bar-note{display:none}.card .bar-row{grid-template-columns:1fr 80px}
  .deltas{grid-template-columns:repeat(2,1fr)}.banner-title{font-size:30px}
  .dv-row{grid-template-columns:1fr 60px}.dv-left,.dv-right{display:none}.dv-label{text-align:left}
  .cols{height:220px;gap:8px}
}
@media print{.hero,.card,.fine,.num,.delta{break-inside:avoid}details{display:block}button{display:none}}
`;

/** The full HTML page for any report. */
export function renderHtml(r: Report): string {
  const titles: Record<string, string> = { analyze: "report", why: "why", compare: "compare", budget: "budget", ts7: "TypeScript 7", snapshot: "snapshot" };
  const body =
    r.command === "why" ? whyBody(r)
    : r.command === "compare" ? compareBody(r)
    : r.command === "ts7" ? ts7Body(r)
    : r.command === "budget" && r.budget ? `${budgetSection(r.budget, true)}${numbers(r.budget.measurement)}`
    : analyzeBody(r);
  const project = r.measurement?.project ?? r.why?.project ?? r.comparison?.head.project ?? r.budget?.measurement.project ?? r.ts7?.from.measurement.project ?? "";
  // The JSON report travels with the page; "<" is escaped so it cannot close the script tag.
  const json = JSON.stringify(r).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(project)} · typescript-perf ${esc(titles[r.command] ?? r.command)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="page">
${header(r, titles[r.command] ?? r.command)}
${body}
<footer>
  <span>typescript-perf ${esc(r.tool.version)}</span>
  <a href="https://github.com/MartinFerret/typescript-perf#reading-the-numbers" target="_blank" rel="noopener">How to read this report</a>
  <button type="button" id="dl">Download JSON</button>
</footer>
</main>
<script type="application/json" id="report">${json}</script>
<script>
document.getElementById("dl").addEventListener("click", function () {
  var url = URL.createObjectURL(new Blob([document.getElementById("report").textContent], { type: "application/json" }));
  var link = document.createElement("a");
  link.href = url; link.download = "typescript-perf-report.json"; link.click();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
});
</script>
</body>
</html>
`;
}
