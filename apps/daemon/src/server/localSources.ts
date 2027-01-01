import type { ChatSourceId } from "@airdust/contracts";

import { getCalendarApp, listChatApps, listMacApps } from "../adapters/appModules.ts";
import type { LocalSource } from "./LocalNews.ts";

/** How the apps on this Mac are read again. */
export interface LocalReaders {
  readonly readChats: (source: ChatSourceId) => Promise<void>;
  readonly readCalendar: () => Promise<void>;
  /** Reads mail, notes and reminders, as far as those have changed. */
  readonly readOthers: () => Promise<void>;
}

/** The apps on this Mac that Airdust reads. A chat app only counts while it is connected. */
export function listLocalSources(readers: LocalReaders): ReadonlyArray<LocalSource> {
  const { readChats, readCalendar, readOthers } = readers;
  const chatApps = listChatApps().flatMap(({ id, listDatabases, signIn }) => {
    if (listDatabases === undefined) return [];
    return {
      name: id,
      listDatabases: () => (signIn.isUnlocked() ? listDatabases() : []),
      read: () => readChats(id),
    };
  });
  return [
    ...chatApps,
    { name: "calendar", listDatabases: getCalendarApp().listDatabases, read: readCalendar },
    ...listMacApps().map(({ id, listDatabases }) => ({
      name: id,
      listDatabases,
      read: readOthers,
    })),
  ];
}
