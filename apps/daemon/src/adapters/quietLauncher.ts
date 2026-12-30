import { readAppProcess, readProgram } from "./macApp.ts";

const LAUNCHER_TIMEOUT_MS = 25_000;
const OPEN_TIMEOUT_MS = 20_000;

const LAUNCHER_SOURCE = String.raw`
ObjC.import("AppKit");
ObjC.import("CoreGraphics");
ObjC.bindFunction("dlsym", ["unsigned long", ["unsigned long", "char *"]]);
const RTLD_DEFAULT = -2;
const NO_DOCK_ICON_KEY = "_kLSOpenOptionUIElementLaunchKey";
const OPEN_WAIT_SECONDS = 10;
function pump(seconds) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(seconds));
}
function isPresent(value) {
  return value !== undefined && value !== null && !value.isNil();
}
function runningApp(bundleId) {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
  return Number(apps.count) === 0 ? null : apps.objectAtIndex(0);
}
function hasWindowOnScreen(pid) {
  const options = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
  const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(options, 0))) || [];
  return windows.some(function (window) {
    return window.kCGWindowOwnerPID === pid && window.kCGWindowLayer === 0 && window.kCGWindowAlpha > 0;
  });
}
function hiddenConfiguration() {
  const configuration = $.NSWorkspaceOpenConfiguration.configuration;
  configuration.activates = false;
  configuration.hides = true;
  configuration.addsToRecentItems = false;
  configuration.promptsUserIfNeeded = false;
  configuration.arguments = ["-ApplePersistenceIgnoreState", "YES"];
  return configuration;
}
function canLeaveOutDockIcon(configuration) {
  if (!configuration.respondsToSelector("_setAdditionalLSOpenOptions:")) return false;
  return Number($.dlsym(RTLD_DEFAULT, NO_DOCK_ICON_KEY)) !== 0;
}
function openApp(url, configuration) {
  const result = { isFinished: false, app: null, detail: "" };
  $.NSWorkspace.sharedWorkspace.openApplicationAtURLConfigurationCompletionHandler(url, configuration, function (app, error) {
    if (isPresent(error)) result.detail = error.localizedDescription.js;
    if (isPresent(app)) result.app = app;
    result.isFinished = true;
  });
  const deadline = Date.now() + OPEN_WAIT_SECONDS * 1000;
  while (!result.isFinished && Date.now() < deadline) pump(0.05);
  return result;
}
function start(bundleId) {
  if (runningApp(bundleId) !== null) return "running";
  const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(bundleId);
  if (!isPresent(url)) return "failed: not installed";
  const configuration = hiddenConfiguration();
  const isQuiet = canLeaveOutDockIcon(configuration);
  if (isQuiet) {
    const launchOptions = $.NSMutableDictionary.dictionary;
    launchOptions.setObjectForKey($.NSNumber.numberWithBool(true), NO_DOCK_ICON_KEY);
    configuration.setValueForKey(launchOptions, "_additionalLSOpenOptions");
  }
  let opened = openApp(url, configuration);
  let app = opened.app !== null ? opened.app : runningApp(bundleId);
  if (app === null && isQuiet && opened.detail !== "") {
    opened = openApp(url, hiddenConfiguration());
    app = opened.app !== null ? opened.app : runningApp(bundleId);
  }
  if (app === null) return "failed: " + opened.detail;
  if (!app.terminated && hasWindowOnScreen(Number(app.processIdentifier)) && !Boolean(app.hide)) {
    openApp(url, hiddenConfiguration());
    return "hidden";
  }
  return isQuiet ? "quiet" : "hidden";
}
function quit(bundleId) {
  const app = runningApp(bundleId);
  if (app === null) return "closed";
  return Boolean(app.terminate) ? "asked" : "failed: could not be asked to quit";
}
function run(argv) {
  return argv[0] === "start" ? start(argv[1]) : quit(argv[1]);
}
`;

/**
 * Starts an app in the background without a Dock icon, or asks it to quit the way the Dock does.
 * The Dock icon is left out with an option macOS does not document, so it is looked up on every
 * start. Without it the app starts hidden, with its Dock icon. Neither sends the app a script.
 */
export async function askQuietLauncher(
  task: "start" | "quit",
  bundleId: string,
): Promise<string | undefined> {
  const args = ["-l", "JavaScript", "-e", LAUNCHER_SOURCE, task, bundleId];
  return (await readProgram("/usr/bin/osascript", args, LAUNCHER_TIMEOUT_MS))?.trim();
}

/**
 * Starts an app without a Dock icon, or hidden with one when that fails, and says whether macOS
 * accepted that. One that came up all the same is not opened again, as that would show its icon.
 */
export async function startInBackground(appName: string, bundleId: string): Promise<boolean> {
  const answer = await askQuietLauncher("start", bundleId);
  if (answer !== undefined && !answer.startsWith("failed")) return true;
  process.stderr.write(`[airdustd] ${appName} did not start quietly: ${answer ?? "no answer"}\n`);
  if ((await readAppProcess(bundleId)).pid !== undefined) return true;
  const args = ["-g", "-j", "-b", bundleId];
  return (await readProgram("/usr/bin/open", args, OPEN_TIMEOUT_MS)) !== undefined;
}
