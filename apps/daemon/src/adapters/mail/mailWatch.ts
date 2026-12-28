// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

const WATCH_SECONDS = 86_400;
const WATCH_AGAIN_MS = 30_000;
const GATHER_MS = 300;
const NOTICES = [
  "+kLSNotifyApplicationLaunch",
  "+kLSNotifyLaunchFinished",
  "+kLSNotifyApplicationDeath",
  "+kLSNotifyApplicationAbnormalDeath",
  "+kLSNotifyApplicationTypeChanged",
];

/**
 * Hears from Launch Services that Mail starts, ends, or gets or loses its Dock icon, which costs
 * nothing while nothing happens. `getPid` is the Mail known so far, because not every notice names
 * the app. Returns what ends the watch.
 */
export function watchMail(getPid: () => number | undefined, onChange: () => void): () => void {
  let child: NodeChildProcess.ChildProcess | undefined;
  let gatherTimer: ReturnType<typeof setTimeout> | undefined;
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;

  const isAboutMail = (line: string): boolean =>
    /"com\.apple\.mail"|affectedASN="Mail"/i.test(line) ||
    Number(/"pid"=(\d+)/.exec(line)?.[1] ?? 0) === getPid();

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
      if (isStopped || !isAboutMail(line)) return;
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
