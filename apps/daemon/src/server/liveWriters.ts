import { CalendarWriteback } from "../adapters/calendar/calendarWriteback.ts";
import { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { VoiceWriter } from "./VoiceWriter.ts";

/** What writes to the calendar and the reminders of this Mac, and writes out voice messages. */
export interface LiveWriters {
  readonly calendar: CalendarWriteback;
  readonly reminders: ReminderWriteback;
  readonly voice: VoiceWriter;
}

/** Makes the writers of a daemon that reads real accounts. */
export function makeLiveWriters({
  store,
  dataDir,
  readBack,
  onNotify,
}: {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly readBack: ConstructorParameters<typeof CalendarWriteback>[0]["readBack"];
  readonly onNotify: () => void;
}): LiveWriters {
  return {
    calendar: new CalendarWriteback({ store, readBack }),
    reminders: new ReminderWriteback({ store, onNotify }),
    voice: new VoiceWriter({ store, dataDir, onChanged: onNotify }),
  };
}
