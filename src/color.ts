/* Terminal primitives, no dependency. Colors respect NO_COLOR (https://no-color.org)
   and FORCE_COLOR, and are only used on a TTY. Everything stays readable without
   color: badges keep their text, bars keep their length. */

let enabled = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== "0") enabled = !process.env.NO_COLOR;

export function setColor(on: boolean): void {
  enabled = on && !process.env.NO_COLOR;
}
export const colorEnabled = (): boolean => enabled;

const wrap = (open: number, close: number) => (s: string) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : s);

export const bold = wrap(1, 22);
export const dim = wrap(2, 22);
export const italic = wrap(3, 23);
export const inverse = wrap(7, 27);
export const red = wrap(31, 39);
export const green = wrap(32, 39);
export const yellow = wrap(33, 39);
export const blue = wrap(34, 39);
export const magenta = wrap(35, 39);
export const cyan = wrap(36, 39);
export const gray = wrap(90, 39);

/** Visible width of a string, ignoring ANSI color codes and hyperlinks. */
export const width = (s: string): number => [...s.replace(/\x1b\]8;;[^\x07]*\x07/g, "").replace(/\x1b\[[\d;]*m/g, "")].length;
export const padEnd = (s: string, n: number): string => s + " ".repeat(Math.max(0, n - width(s)));
export const padStart = (s: string, n: number): string => " ".repeat(Math.max(0, n - width(s))) + s;

/** Output width: the terminal's, kept between 72 and 110 columns for readability. */
export function columns(): number {
  const c = process.stdout.columns || Number(process.env.COLUMNS) || 100;
  return Math.max(72, Math.min(110, c));
}

/**
 * Word-wrap text to `max` visible columns. Continuation lines are prefixed with
 * `indent`. ANSI codes are kept and never split.
 */
export function wrapText(text: string, max: number, indent = ""): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(/ +/)) {
    const candidate = line ? `${line} ${w}` : w;
    if (line && width(candidate) > max) {
      lines.push(line);
      line = w;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines.map((l, i) => (i === 0 ? l : indent + l));
}

/** A horizontal bar: `value` out of `max`, `size` cells wide. */
export function bar(value: number, max: number, size: number, color: (s: string) => string = cyan): string {
  const cells = max > 0 ? Math.min(size, Math.max(value > 0 ? 1 : 0, Math.round((value / max) * size))) : 0;
  return color("█".repeat(cells)) + dim("░".repeat(Math.max(0, size - cells)));
}

/** A severity or status badge: inverse color when colors are on, [TEXT] otherwise. */
export function badge(text: string, color: (s: string) => string): string {
  return enabled ? bold(color(inverse(` ${text} `))) : `[${text}]`;
}

/** A clickable terminal hyperlink (OSC 8) when colors are on; the plain URL otherwise. */
export function link(url: string, label = url): string {
  return enabled && !process.env.CI ? `\x1b]8;;${url}\x07${label}\x1b]8;;\x07` : url;
}
