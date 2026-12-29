/**
 * The part of the window program that talks to macOS: it reads and presses what WhatsApp shows
 * through Accessibility. Everything else in the program only uses these functions.
 */
export const WINDOW_ELEMENTS_SOURCE = String.raw`
function readElements() {
  ObjC.import("AppKit");
  ObjC.import("ApplicationServices");
  ObjC.import("CoreGraphics");
  ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
  ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id*"]]);
  ObjC.bindFunction("AXUIElementSetAttributeValue", ["int", ["id", "id", "id"]]);
  ObjC.bindFunction("AXUIElementPerformAction", ["int", ["id", "id"]]);
  ObjC.bindFunction("AXIsProcessTrustedWithOptions", ["bool", ["id"]]);
  ObjC.bindFunction("CGSessionCopyCurrentDictionary", ["id", []]);
  ObjC.bindFunction("CGEventSourceSecondsSinceLastEventType", ["double", ["int", "unsigned int"]]);
  const BUNDLE_ID = "net.whatsapp.WhatsApp";
  const ANY_INPUT = 4294967295;
  const V_KEY = 9;
  const COMMAND = 0x100000;
  const workspace = $.NSWorkspace.sharedWorkspace;
  const pasteboard = $.NSPasteboard.generalPasteboard;

  function findApp() {
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(BUNDLE_ID);
    return Number(apps.count) === 0 ? null : apps.objectAtIndex(0);
  }
  function read(element, attribute) {
    const value = Ref();
    const error = $.AXUIElementCopyAttributeValue(element, $(attribute), value);
    return error === 0 ? value[0] : null;
  }
  function toList(values) {
    const list = [];
    for (let index = 0; values && index < Number(values.count); index += 1) {
      list.push(values.objectAtIndex(index));
    }
    return list;
  }
  function sendKey(key, isDown, modifiers) {
    const event = $.CGEventCreateKeyboardEvent($(), key, isDown);
    $.CGEventSetFlags(event, modifiers);
    $.CGEventPostToPid(findApp().processIdentifier, event);
  }
  function open(...what) {
    const inBackground = ["-g", ...what];
    $.NSTask.launchedTaskWithLaunchPathArguments("/usr/bin/open", inBackground).waitUntilExit;
  }

  return {
    isAllowed: (isAsking) =>
      Boolean($.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: isAsking }))),
    isLocked: () => {
      const session = $.CGSessionCopyCurrentDictionary();
      const isLocked = session && session.objectForKey("CGSSessionScreenIsLocked");
      return Boolean(isLocked && isLocked.js);
    },
    now: () => Date.now(),
    /** Also lets macOS tell which app is in front by now. */
    wait: (seconds) => delay(seconds),
    secondsSinceInput: () => Number($.CGEventSourceSecondsSinceLastEventType(0, ANY_INPUT)),
    app: () => {
      const app = findApp();
      return app && $.AXUIElementCreateApplication(app.processIdentifier);
    },
    isHidden: () => Boolean(findApp().isHidden),
    hide: () => findApp().hide,
    /** Shows the window again behind the app that is in front. */
    unhide: () => findApp().unhide,
    readFront: () => workspace.frontmostApplication,
    isWhatsAppInFront: () => Boolean(findApp() && findApp().isActive),
    bringBack: (app) => app.activateWithOptions(0),
    showWindow: () => open("-b", BUNDLE_ID),
    openLink: (link) => open(link),
    list: (element, attribute) => toList(read(element, attribute)),
    element: (element, attribute) => read(element, attribute),
    text: (element, attribute) => {
      const value = read(element, attribute);
      if (!value) return "";
      if (value.isKindOfClass($.NSString)) return value.js;
      return value.isKindOfClass($.NSAttributedString) ? value.string.js : "";
    },
    isOn: (element, attribute) => {
      const value = read(element, attribute);
      return Boolean(value && value.isKindOfClass($.NSNumber) && value.boolValue);
    },
    set: (element, attribute, value) =>
      $.AXUIElementSetAttributeValue(element, $(attribute), $(value)) === 0,
    act: (element, action) => $.AXUIElementPerformAction(element, $(action)) === 0,
    isSame: (one, other) => Boolean(one.isEqual(other)),
    keepClipboard: () =>
      toList(pasteboard.pasteboardItems).map((item) =>
        toList(item.types).map((type) => ({ type, data: item.dataForType(type) })),
      ),
    putFileOnClipboard: (path) => {
      pasteboard.clearContents;
      pasteboard.writeObjects($([$.NSURL.fileURLWithPath(path)]));
      return Number(pasteboard.changeCount);
    },
    /**
     * Presses Command V in WhatsApp only, also while it is not in front. Its Paste menu item stays
     * off then. The key has to come up without Command, or WhatsApp goes on pasting.
     */
    paste: () => {
      sendKey(V_KEY, true, COMMAND);
      sendKey(V_KEY, false, 0);
    },
    /** Presses a key in WhatsApp only, also while it is not in front. */
    pressKey: (key) => {
      sendKey(key, true, 0);
      delay(0.03);
      sendKey(key, false, 0);
    },
    isClipboardOurs: (changeCount) => Number(pasteboard.changeCount) === changeCount,
    restoreClipboard: (kept, changeCount) => {
      if (Number(pasteboard.changeCount) !== changeCount) return;
      const items = kept.map((parts) => {
        const item = $.NSPasteboardItem.alloc.init;
        for (const { type, data } of parts) if (data) item.setDataForType(data, type);
        return item;
      });
      pasteboard.clearContents;
      if (items.length > 0) pasteboard.writeObjects($(items));
    },
  };
}
`;
