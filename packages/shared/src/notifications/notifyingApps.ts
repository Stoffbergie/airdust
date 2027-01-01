import type { NotifyingApp } from "@airdust/contracts";

/**
 * The apps that notify about what Airdust notifies about too, by their names in macOS. Calendar and
 * Reminders are not among them, because Airdust leaves those alerts to macOS.
 */
export const NOTIFYING_APP_IDS: Readonly<Record<NotifyingApp, string>> = {
  mail: "com.apple.mail",
  teams: "com.microsoft.teams2",
  slack: "com.tinyspeck.slackmacgap",
  whatsapp: "net.whatsapp.WhatsApp",
};
