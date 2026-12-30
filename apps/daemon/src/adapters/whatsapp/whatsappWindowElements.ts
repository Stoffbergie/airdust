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
  ObjC.bindFunction("AXUIElementCopyActionNames", ["int", ["id", "id*"]]);
  ObjC.bindFunction("AXValueCreate", ["id", ["int", "void *"]]);
  ObjC.bindFunction("AXIsProcessTrustedWithOptions", ["bool", ["id"]]);
  ObjC.bindFunction("CGSessionCopyCurrentDictionary", ["id", []]);
  ObjC.bindFunction("CGEventSourceSecondsSinceLastEventType", ["double", ["int", "unsigned int"]]);
  const BUNDLE_ID = "net.whatsapp.WhatsApp";
  const ANY_INPUT = 4294967295;
  const A_KEY = 0;
  const X_KEY = 7;
  const V_KEY = 9;
  const COMMAND = 0x100000;
  /** 100000 to the right and down, for which macOS takes the last corner of the screen. */
  const FAR_AWAY = "AAAAAABq+EAAAAAAAGr4QA==";
  /** 120 to the right and 80 down. */
  const NEAR = "AAAAAAAAXkAAAAAAAABUQA==";
  const POINT = 1;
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
  function readActions(element) {
    const names = Ref();
    const error = $.AXUIElementCopyActionNames(element, names);
    return error === 0 ? toList(names[0]).map((name) => name.js) : [];
  }
  function toPlace(numbers) {
    const data = $.NSData.alloc.initWithBase64EncodedStringOptions(numbers, 0);
    return $.AXValueCreate(POINT, data.bytes);
  }
  function move(window, place) {
    $.AXUIElementSetAttributeValue(window, $("AXPosition"), place);
  }
  function sendKey(key, isDown, modifiers) {
    const event = $.CGEventCreateKeyboardEvent($(), key, isDown);
    $.CGEventSetFlags(event, modifiers);
    $.CGEventPostToPid(findApp().processIdentifier, event);
  }
  function pressWithCommand(key) {
    sendKey(key, true, COMMAND);
    sendKey(key, false, 0);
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
    /** One without a Dock icon is out of sight too, and comes in sight with a link. */
    isHidden: () =>
      Boolean(findApp().isHidden) ||
      Number(findApp().activationPolicy) !== Number($.NSApplicationActivationPolicyRegular),
    readPlace: (window) => read(window, "AXPosition"),
    nearPlace: () => toPlace(NEAR),
    move,
    moveAway: (window) => move(window, toPlace(FAR_AWAY)),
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
    actions: readActions,
    act: (element, action) => $.AXUIElementPerformAction(element, $(action)) === 0,
    isSame: (one, other) => Boolean(one.isEqual(other)),
    keepClipboard: () =>
      toList(pasteboard.pasteboardItems).map((item) =>
        toList(item.types).map((type) => ({ type, data: item.dataForType(type) })),
      ),
    putTextOnClipboard: (text) => {
      pasteboard.clearContents;
      pasteboard.setStringForType($(text), $.NSPasteboardTypeString);
      return Number(pasteboard.changeCount);
    },
    putFileOnClipboard: (path) => {
      pasteboard.clearContents;
      pasteboard.writeObjects($([$.NSURL.fileURLWithPath(path)]));
      return Number(pasteboard.changeCount);
    },
    /**
     * Presses Command V in WhatsApp only, also while it is not in front. Its Paste menu item stays
     * off then. The key has to come up without Command, or WhatsApp goes on pasting.
     */
    paste: () => pressWithCommand(V_KEY),
    /** WhatsApp only notices that a box was emptied when that was done by hand. */
    cutAll: () => [A_KEY, X_KEY].forEach(pressWithCommand),
    countClipboard: () => Number(pasteboard.changeCount),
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
