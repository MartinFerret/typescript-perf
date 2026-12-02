import type { Settings } from "./settings.ts";

// Reads one section of the settings. The key is checked by the compiler.
export function section<K extends keyof Settings>(settings: Settings, key: K): Settings[K] {
  return settings[key];
}

export function isEnabled(settings: Settings): boolean {
  const notifications = settings.notifications.group0;
  return notifications.option2 === true;
}

export function label(name: string, count: number): string {
  return `${name} (${count})`;
}
