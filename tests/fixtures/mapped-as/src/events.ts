import type { Config } from "./config.ts";
import type { PathValue, Paths } from "./paths.ts";

// One event per setting, e.g. "section0.group1.key2:changed".
export type SettingsEvents = {
  [P in Paths<Config> as `${P}:changed`]: (value: PathValue<Config, P>) => void;
};

export function on<E extends keyof SettingsEvents>(event: E, handler: SettingsEvents[E]): void {
  void event; void handler;
}
