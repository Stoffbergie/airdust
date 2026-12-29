import type { AccountSummary, NotificationsView, NotifyingApp } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

/** An app that notifies about the same things as Airdust. */
export interface OtherNotifyingApp {
  readonly id: NotifyingApp;
  readonly name: string;
  readonly note?: string;
  /** Whether its notifications are known to be off. */
  readonly isQuiet: boolean;
}

const OTHER_APPS: ReadonlyArray<Omit<OtherNotifyingApp, "isQuiet">> = [
  { id: "mail", name: "Apple Mail" },
  { id: "teams", name: "Microsoft Teams" },
  { id: "slack", name: CHAT_SOURCE_NAMES.slack },
  { id: "whatsapp", name: CHAT_SOURCE_NAMES.whatsapp, note: "Its calls go quiet too" },
];

/** Lists the apps that notify a second time about what is in Airdust. */
export function listNotifyingApps(
  accounts: ReadonlyArray<AccountSummary>,
  view: NotificationsView | null,
): ReadonlyArray<OtherNotifyingApp> {
  const usedSources = new Set(
    accounts.filter(({ enabled }) => enabled).map(({ source }) => source),
  );
  const quietApps = new Set(view?.quietApps);
  return OTHER_APPS.filter(({ id }) => usedSources.has(id)).map((app) => ({
    ...app,
    isQuiet: quietApps.has(app.id),
  }));
}
