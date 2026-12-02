import type { Settings } from "./settings.ts";
import { read } from "./paths.ts";
import { isEnabled, section } from "./store.ts";

export function summary(settings: Settings): string {
  const editor = section(settings, "editor");
  return `${editor.group0.option0} ${isEnabled(settings) ? "on" : "off"}`;
}

export const everything = (settings: Settings) => [
  read(settings, "account.group0.option0"),
  read(settings, "billing.group1.option3"),
  read(settings, "editor.group2.option1"),
  read(settings, "notifications.group3.option4"),
  read(settings, "privacy.group4.option2"),
  read(settings, "appearance.group0.option0"),
  read(settings, "account.group1.option3"),
  read(settings, "billing.group2.option1"),
  read(settings, "editor.group3.option4"),
  read(settings, "notifications.group4.option2"),
  read(settings, "privacy.group0.option0"),
  read(settings, "appearance.group1.option3"),
  read(settings, "account.group2.option1"),
  read(settings, "billing.group3.option4"),
  read(settings, "editor.group4.option2"),
  read(settings, "notifications.group0.option0"),
  read(settings, "privacy.group1.option3"),
  read(settings, "appearance.group2.option1"),
  read(settings, "account.group3.option4"),
  read(settings, "billing.group4.option2"),
  read(settings, "editor.group0.option0"),
  read(settings, "notifications.group1.option3"),
  read(settings, "privacy.group2.option1"),
  read(settings, "appearance.group3.option4"),
  read(settings, "account.group4.option2"),
  read(settings, "billing.group0.option0"),
  read(settings, "editor.group1.option3"),
  read(settings, "notifications.group2.option1"),
  read(settings, "privacy.group3.option4"),
  read(settings, "appearance.group4.option2"),
  read(settings, "account.group0.option0"),
  read(settings, "billing.group1.option3"),
  read(settings, "editor.group2.option1"),
  read(settings, "notifications.group3.option4"),
  read(settings, "privacy.group4.option2"),
  read(settings, "appearance.group0.option0"),
  read(settings, "account.group1.option3"),
  read(settings, "billing.group2.option1"),
  read(settings, "editor.group3.option4"),
  read(settings, "notifications.group4.option2"),
];
