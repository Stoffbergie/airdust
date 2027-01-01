import { getCalendarApp, listMacApps } from "../modules/appModules.ts";
import type { CalendarWriter, ReadBack } from "../modules/calendarApp.ts";
import { VoiceWriter } from "../modules/voice/VoiceWriter.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** What writes to the calendar and the other apps of this Mac, and writes out voice messages. */
export interface LiveWriters {
  readonly calendar: CalendarWriter;
  readonly stopMacApps: () => void;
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
  readonly readBack: ReadBack;
  readonly onNotify: () => void;
}): LiveWriters {
  const stops = listMacApps().map(({ startWriting }) => startWriting?.(store, onNotify));
  return {
    calendar: getCalendarApp().makeWriter({ store, readBack }),
    stopMacApps: () => {
      for (const stop of stops) stop?.();
    },
    voice: new VoiceWriter({ store, dataDir, onChanged: onNotify }),
  };
}
