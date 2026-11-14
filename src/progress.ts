import { cyan, dim } from "./color.js";

/* A one-line progress indicator on stderr: spinner, current step, elapsed time.
   Only on an interactive terminal; silent in CI and when output is piped. */

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface Progress {
  update(step: string): void;
  stop(): void;
}

export function progress(enabled = Boolean(process.stderr.isTTY) && !process.env.CI): Progress {
  if (!enabled) return { update() {}, stop() {} };
  const start = Date.now();
  let step = "starting";
  let frame = 0;
  const draw = () => {
    const s = Math.round((Date.now() - start) / 100) / 10;
    const line = `${cyan(FRAMES[frame++ % FRAMES.length])} ${step} ${dim(`${s.toFixed(1)} s`)}`;
    process.stderr.write(`\r\x1b[2K${line}`);
  };
  const timer = setInterval(draw, 80);
  timer.unref();
  return {
    update(s: string) {
      step = s;
      draw();
    },
    stop() {
      clearInterval(timer);
      process.stderr.write("\r\x1b[2K");
    },
  };
}
