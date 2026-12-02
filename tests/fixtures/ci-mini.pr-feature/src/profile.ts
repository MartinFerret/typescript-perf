import type { Settings } from "./settings.ts";
import { section } from "./store.ts";

export interface Profile {
  id: string;
  name: string;
  tags: string[];
  preferences: Partial<Settings["appearance"]>;
}

export type ProfilePatch = Partial<Pick<Profile, "name" | "tags" | "preferences">>;

export function update(profile: Profile, patch: ProfilePatch): Profile {
  return { ...profile, ...patch, tags: [...new Set([...profile.tags, ...(patch.tags ?? [])])] };
}

export function byName(profiles: Profile[]): Map<string, Profile> {
  return new Map(profiles.map((p) => [p.name, p] as const));
}

export function theme(settings: Settings, profile: Profile): Readonly<Settings["appearance"]> {
  return { ...section(settings, "appearance"), ...profile.preferences };
}

export const names = (profiles: Profile[]): string[] => profiles.filter((p) => p.tags.length > 0).map((p) => p.name).sort();
