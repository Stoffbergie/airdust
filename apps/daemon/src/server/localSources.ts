import { getChatApp, listMacApps } from "../adapters/appModules.ts";
import { listCalendarDatabases } from "../adapters/calendar/calendarDatabases.ts";
import { findEnvelopeIndex } from "../adapters/mail/mailPaths.ts";
import { whatsAppChatsPath } from "../adapters/whatsapp/whatsappFolder.ts";
import type { LocalSource } from "./LocalNews.ts";

function listMailDatabases(): ReadonlyArray<string> {
  const index = findEnvelopeIndex();
  return index === undefined ? [] : [index.indexPath];
}

/** How the apps on this Mac are read again. */
export interface LocalReaders {
  readonly readWhatsApp: () => Promise<void>;
  readonly readCalendar: () => Promise<void>;
  /** Reads mail, notes and reminders, as far as those have changed. */
  readonly readOthers: () => Promise<void>;
}

/** The apps on this Mac that Airdust reads. WhatsApp only counts while it is connected. */
export function listLocalSources(readers: LocalReaders): ReadonlyArray<LocalSource> {
  const { readWhatsApp, readCalendar, readOthers } = readers;
  return [
    {
      name: "whatsapp",
      listDatabases: () =>
        getChatApp("whatsapp").signIn.isUnlocked() ? [whatsAppChatsPath()] : [],
      read: readWhatsApp,
    },
    { name: "calendar", listDatabases: listCalendarDatabases, read: readCalendar },
    { name: "mail", listDatabases: listMailDatabases, read: readOthers },
    ...listMacApps().map(({ id, listDatabases }) => ({
      name: id,
      listDatabases,
      read: readOthers,
    })),
  ];
}
