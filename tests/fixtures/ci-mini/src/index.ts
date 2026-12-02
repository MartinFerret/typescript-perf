import type { Settings } from "./settings.ts";
import { isEnabled, section } from "./store.ts";

export function summary(settings: Settings): string {
  const editor = section(settings, "editor");
  return `${editor.group0.option0} ${isEnabled(settings) ? "on" : "off"}`;
}
