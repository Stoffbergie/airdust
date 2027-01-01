import { listMacApps } from "../adapters/appModules.ts";
import { CalendarWriteback } from "../adapters/calendar/calendarWriteback.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { VoiceWriter } from "./VoiceWriter.ts";

/** What writes to the calendar and the other apps of this Mac, and writes out voice messages. */
export interface LiveWriters {
  readonly calendar: CalendarWriteback;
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
  readonly readBack: ConstructorParameters<typeof CalendarWriteback>[0]["readBack"];
  readonly onNotify: () => void;
}): LiveWriters {
  const stops = listMacApps().map(({ startWriting }) => startWriting?.(store, onNotify));
  return {
    calendar: new CalendarWriteback({ store, readBack }),
    stopMacApps: () => {
      for (const stop of stops) stop?.();
    },
    voice: new VoiceWriter({ store, dataDir, onChanged: onNotify }),
  };
}
