// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

const WATCH_SECONDS = 86_400;
const WATCH_AGAIN_MS = 30_000;
const GATHER_MS = 300;
/** WhatsApp has one in front of its name. */
const DIRECTION_MARK = "\u200e";
const NOTICES = [
  "+kLSNotifyApplicationLaunch",
  "+kLSNotifyLaunchFinished",
  "+kLSNotifyApplicationDeath",
  "+kLSNotifyApplicationAbnormalDeath",
  "+kLSNotifyApplicationTypeChanged",
];

/** An app as its notices name it, and the process known so far, as not every notice has a name. */
interface WatchedApp {
  readonly bundleId: string;
  readonly name: string;
  readonly getPid: () => number | undefined;
}

/**
 * Hears from Launch Services that an app starts, ends, or gets or loses its Dock icon, which costs
 * nothing while nothing happens. Returns what ends the watch.
 */
export function watchApp({ bundleId, name, getPid }: WatchedApp, onChange: () => void): () => void {
  let child: NodeChildProcess.ChildProcess | undefined;
  let gatherTimer: ReturnType<typeof setTimeout> | undefined;
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;

  const names = [`"${bundleId}"`, `affectedASN="${name}"`];
  const isAboutApp = (line: string): boolean => {
    const shown = line.replaceAll(DIRECTION_MARK, "");
    const pid = Number(/"pid"=(\d+)/.exec(shown)?.[1] ?? 0);
    return names.some((part) => shown.includes(part)) || pid === getPid();
  };

  const listenAgain = (): void => {
    if (isStopped || againTimer !== undefined) return;
    againTimer = setTimeout(() => {
      againTimer = undefined;
      onChange();
      listen();
    }, WATCH_AGAIN_MS);
    againTimer.unref();
  };

  const listen = (): void => {
    const args = ["listen", ...NOTICES, "wait", "-duration", String(WATCH_SECONDS)];
    child = NodeChildProcess.spawn("/usr/bin/lsappinfo", args, {
      stdio: ["ignore", "pipe", "ignore"],
    });
    child.on("error", listenAgain);
    child.on("exit", listenAgain);
    if (child.stdout === null) return;
    NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
      if (isStopped || !isAboutApp(line)) return;
      clearTimeout(gatherTimer);
      gatherTimer = setTimeout(onChange, GATHER_MS);
    });
  };

  listen();
  return () => {
    isStopped = true;
    clearTimeout(gatherTimer);
    clearTimeout(againTimer);
    child?.kill();
  };
}
