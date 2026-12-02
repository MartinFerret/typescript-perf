import type { Settings } from "./settings.ts";

export type Paths<T> = T extends object
  ? { [K in keyof T & string]: T[K] extends object ? K | `${K}.${Paths<T[K]>}` : K }[keyof T & string]
  : never;

export type ValueAt<T, P extends string> = P extends `${infer K}.${infer Rest}`
  ? K extends keyof T ? ValueAt<T[K], Rest> : never
  : P extends keyof T ? T[P] : never;

export type SettingPath = Paths<Settings>;

export function read<P extends SettingPath>(settings: Settings, path: P): ValueAt<Settings, P> {
  let value: unknown = settings;
  for (const key of path.split(".")) value = (value as Record<string, unknown>)[key];
  return value as ValueAt<Settings, P>;
}
