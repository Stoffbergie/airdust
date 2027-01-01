import type { ChatSourceId } from "@airdust/contracts";

import type { ChatAppModule } from "./appModule.ts";
import {
  registerCalendarApp,
  registerChatApp,
  registerMacApp,
  registerMailApp,
} from "./appModules.ts";
import { calendarModule } from "./calendar/calendarModule.ts";
import { mailModule } from "./mail/mailModule.ts";
import { notesModule } from "./notes/notesModule.ts";
import { registerReaders } from "./registerReaders.ts";
import { remindersModule } from "./reminders/remindersModule.ts";
import { slackModule } from "./slack/slackModule.ts";
import { teamsModule } from "./teams/teamsModule.ts";
import { whatsappModule } from "./whatsapp/whatsappModule.ts";

/** The one place that knows which apps there are. */
const CHAT_APPS: Record<ChatSourceId, ChatAppModule> = {
  teams: teamsModule,
  slack: slackModule,
  whatsapp: whatsappModule,
};

/** Makes every app known to the daemon. Runs before anything is read. */
export function registerApps(): void {
  registerReaders();
  for (const app of Object.values(CHAT_APPS)) registerChatApp(app);
  registerCalendarApp(calendarModule);
  registerMailApp(mailModule);
  registerMacApp(notesModule);
  registerMacApp(remindersModule);
}
