// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { registerApps } from "../../apps/daemon/src/adapters/registerApps.ts";
import { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { measureActions } from "./actionWork.ts";
import { measureAnswers } from "./answerWork.ts";
import { measureCalendar } from "./calendarWork.ts";
import { measureChats } from "./chatWork.ts";
import { buildMadeUpHome } from "./madeUpHome.ts";
import { NOW_MS } from "./measurements.ts";
import { measurePace } from "./paceWork.ts";
import { measureSources } from "./sourceWork.ts";
import { MADE_UP_HOME_PREFIX } from "./speedLimits.ts";
import { startCounting } from "./workCounter.ts";

/**
 * Stands still, so that no work depends on how busy the machine is. Only the clock that times work
 * goes on: 1 ms each time it is read, so work that is cut into short steps still is.
 */
function freezeTheWorld(): void {
  let timesRead = 0;
  Object.defineProperty(process, "platform", { value: "linux" });
  globalThis.fetch = () => Promise.reject(new Error("The speed check may not use the network"));
  NodeTest.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: NOW_MS });
  performance.now = () => {
    timesRead += 1;
    return Date.now() - NOW_MS + timesRead;
  };
}

async function measureSpeed(): Promise<void> {
  const homeDir = NodeOS.homedir();
  if (!NodePath.basename(homeDir).startsWith(MADE_UP_HOME_PREFIX)) {
    throw new Error("The speed check only runs in a made-up home folder; use pnpm speed:ratchet");
  }
  freezeTheWorld();
  registerApps();
  buildMadeUpHome(homeDir, NOW_MS);
  startCounting();
  const store = new StoreDb({
    dbPath: NodePath.join(homeDir, "data/store.sqlite"),
    allowSend: false,
  });
  store.db.exec(`PRAGMA synchronous = OFF`);
  const measured = {
    ...(await measureSources(store, homeDir)),
    ...(await measureChats(store, homeDir)),
    ...(await measureAnswers(store, homeDir)),
    ...(await measureActions(store, homeDir)),
    ...(await measureCalendar(store, homeDir)),
    ...(await measurePace(store)),
  };
  process.stdout.write(JSON.stringify(measured));
}

await measureSpeed();
