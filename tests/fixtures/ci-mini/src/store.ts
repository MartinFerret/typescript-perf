import type { Settings } from "./settings.ts";

// Reads one section of the settings.
export function section<K extends keyof Settings>(settings: Settings, key: K): Settings[K] {
  return settings[key];
}

export function isEnabled(settings: Settings): boolean {
  const group = settings.notifications.group0;
  return group.option2 === true;
}
