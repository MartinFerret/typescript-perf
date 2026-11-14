import { createReadStream } from "node:fs";

/**
 * Stream the objects of a top-level JSON array (trace.json, types.json) one at
 * a time. Traces can be hundreds of megabytes: the whole file is never held
 * in memory, only the object being read.
 */
export async function streamJsonArray(file: string, onItem: (value: Record<string, unknown>) => void): Promise<number> {
  const stream = createReadStream(file, { encoding: "utf8", highWaterMark: 1 << 20 });
  let depth = 0;
  let inString = false;
  let escaped = false;
  let buf = "";
  let start = -1;
  let count = 0;
  for await (const chunk of stream as AsyncIterable<string>) {
    let from = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (c === 92 /* \ */) escaped = true;
        else if (c === 34 /* " */) inString = false;
        continue;
      }
      if (c === 34) inString = true;
      else if (c === 123 /* { */ || c === 91 /* [ */) {
        depth++;
        if (depth === 2 && c === 123) {
          start = i;
          from = i;
          buf = "";
        }
      } else if (c === 125 /* } */ || c === 93 /* ] */) {
        if (depth === 2 && c === 125 && start !== -1) {
          const text = buf + chunk.slice(from, i + 1);
          buf = "";
          start = -1;
          onItem(JSON.parse(text));
          count++;
        }
        depth--;
      }
    }
    if (start !== -1) {
      buf += chunk.slice(from);
      start = 0;
    }
  }
  return count;
}
