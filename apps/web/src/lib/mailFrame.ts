import { isImageInDesignedColumn } from "./mailDesign.ts";
import { readHostFonts } from "./mailFonts.ts";
import {
  attachFrameListeners,
  buildFrameDocument,
  hideBrokenImage,
  measureContentHeight,
} from "./mailFrameDocument.ts";
import { applyMailLook, type HostLook } from "./mailLook.ts";
import { hasHeightMediaQuery } from "./mailMedia.ts";

/** How a mail came out in its frame: how tall, and whether it has a design of its own. */
export interface ShownMail {
  readonly height: number;
  readonly isDesigned: boolean;
}

type AppliedMailLook = ReturnType<typeof applyMailLook>;

function writeFrameLook(
  iframe: HTMLIFrameElement,
  doc: Document,
  frameDoc: string,
  look: HostLook,
): AppliedMailLook {
  iframe.style.colorScheme = "light";
  doc.open();
  doc.write(frameDoc);
  doc.close();
  const applied = applyMailLook(doc, look);
  if (!applied.isDesigned) iframe.style.colorScheme = look.colorScheme;
  for (const image of doc.querySelectorAll("img")) {
    if (image.complete && image.naturalWidth === 0) hideBrokenImage(image);
  }
  return applied;
}

function reapplyFrameLook(
  iframe: HTMLIFrameElement,
  doc: Document,
  look: HostLook,
  applied: AppliedMailLook,
): AppliedMailLook {
  iframe.style.colorScheme = "light";
  applied.reset();
  const next = applyMailLook(doc, look);
  if (!next.isDesigned) iframe.style.colorScheme = look.colorScheme;
  for (const image of doc.images) {
    if (image.complete && image.naturalWidth === 0) hideBrokenImage(image);
  }
  return next;
}

function applyPendingDarkBacking(image: HTMLImageElement, isDesigned: boolean): void {
  if (isDesigned || image.dataset["darkBack"] !== "1") return;
  if (image.offsetWidth === 0 || image.offsetHeight === 0) return;
  delete image.dataset["darkBack"];
  if (image.offsetWidth > 2 && image.offsetHeight > 2) {
    image.style.setProperty("background-color", "rgb(255 255 255)", "important");
  }
}

function flushPendingDarkBackings(doc: Document, isDesigned: boolean): void {
  if (isDesigned) return;
  for (const image of doc.querySelectorAll<HTMLImageElement>('img[data-dark-back="1"]')) {
    applyPendingDarkBacking(image, false);
  }
}

function isTinyImageInContainer(image: HTMLImageElement): boolean {
  return (
    (image.offsetWidth <= 2 || image.offsetHeight <= 2) && image.closest("div, table") !== null
  );
}

function shouldRecheckOnLoad(
  doc: Document,
  image: HTMLImageElement,
  isDesigned: boolean,
  recheckedSrcs: Set<string>,
): boolean {
  applyPendingDarkBacking(image, isDesigned);
  if (isDesigned || image.naturalWidth <= 2 || image.naturalHeight <= 2) return false;
  if (recheckedSrcs.has(image.src)) return false;
  const view = doc.defaultView;
  if (view === null || !isImageInDesignedColumn(view, image)) return false;
  recheckedSrcs.add(image.src);
  return true;
}

const EMPTY_APPLIED: AppliedMailLook = {
  isDesigned: false,
  refreshRoomy: () => undefined,
  reset: () => undefined,
};

function watchFrameSize(
  iframe: HTMLIFrameElement,
  doc: Document,
  callbacks: {
    readonly measure: () => void;
    readonly onWidthChange: () => void;
    readonly initialHeight: number;
  },
  signal: AbortSignal,
): { readonly stop: () => void; readonly allowHeightRecheck: () => void } {
  let lastWidth = iframe.clientWidth;
  let lastHeight = callbacks.initialHeight;
  let heightRechecks = 0;
  const onResize = () => {
    const width = iframe.clientWidth;
    const height = iframe.clientHeight;
    if (width > 0 && width !== lastWidth) {
      lastWidth = width;
      lastHeight = height;
      heightRechecks = 0;
      callbacks.onWidthChange();
    } else if (
      height > 0 &&
      height !== lastHeight &&
      heightRechecks < 2 &&
      hasHeightMediaQuery(doc)
    ) {
      lastHeight = height;
      heightRechecks += 1;
      callbacks.onWidthChange();
    } else {
      callbacks.measure();
    }
  };
  const settleCap = window.setTimeout(callbacks.measure, 100);
  const observer = new ResizeObserver(onResize);
  observer.observe(iframe);
  observer.observe(doc.documentElement);
  observer.observe(doc.body);
  void doc.fonts.ready.then(() => {
    if (!signal.aborted) callbacks.measure();
  });
  return {
    allowHeightRecheck: () => {
      heightRechecks = 0;
    },
    stop: () => {
      window.clearTimeout(settleCap);
      observer.disconnect();
    },
  };
}

function handleFrameImageLoad(
  doc: Document,
  image: HTMLImageElement,
  state: {
    readonly isDesigned: boolean;
    readonly recheckedSrcs: Set<string>;
    readonly recheckIfDesigned: (img: HTMLImageElement) => void;
    readonly render: () => void;
  },
): boolean {
  if (state.isDesigned) {
    if (isTinyImageInContainer(image)) state.recheckIfDesigned(image);
    return false;
  }
  if (!shouldRecheckOnLoad(doc, image, false, state.recheckedSrcs)) return false;
  state.render();
  return true;
}

function createFlipThrottle(onSettle: () => void) {
  let lastFlipAt = 0;
  let flipStreak = 0;
  let settleTimer: number | undefined;
  const clear = () => {
    if (settleTimer === undefined) return;
    window.clearTimeout(settleTimer);
    settleTimer = undefined;
  };
  const recordFlip = () => {
    const now = performance.now();
    flipStreak = now - lastFlipAt < 300 ? flipStreak + 1 : 1;
    lastFlipAt = now;
  };
  const shouldThrottle = (): boolean => {
    const elapsed = performance.now() - lastFlipAt;
    if (flipStreak < 2 || elapsed >= 300) {
      clear();
      return false;
    }
    if (settleTimer === undefined) {
      settleTimer = window.setTimeout(
        () => {
          settleTimer = undefined;
          flipStreak = 0;
          onSettle();
        },
        Math.max(16, 300 - elapsed),
      );
    }
    return true;
  };
  return { clear, recordFlip, shouldThrottle };
}

function createFrameController(
  iframe: HTMLIFrameElement,
  doc: Document,
  readLook: () => HostLook,
  onShown: (shown: ShownMail) => void,
) {
  let applied: AppliedMailLook = EMPTY_APPLIED;
  const measure = () => {
    flushPendingDarkBackings(doc, applied.isDesigned);
    applied.refreshRoomy();
    onShown({ isDesigned: applied.isDesigned, height: measureContentHeight(iframe, doc) });
  };
  const resetTo = (next: AppliedMailLook) => {
    applied = next;
  };
  const reapply = () => {
    const prevDesigned = applied.isDesigned;
    const next = reapplyFrameLook(iframe, doc, readLook(), applied);
    if (next.isDesigned !== prevDesigned) throttle.recordFlip();
    resetTo(next);
    measure();
  };
  const throttle = createFlipThrottle(reapply);
  const recheckIfDesigned = (image: HTMLImageElement) => {
    if (!applied.isDesigned || image.closest("div, table") === null) return;
    reapply();
  };
  const onWidthChange = () => {
    if (throttle.shouldThrottle()) measure();
    else reapply();
  };
  return {
    isDesigned: () => applied.isDesigned,
    measure,
    resetTo,
    recheckIfDesigned,
    onWidthChange,
    clearSettle: throttle.clear,
  };
}

/**
 * Writes a mail into its sandboxed frame and keeps the frame as tall as the mail. Links open
 * outside or jump within the mail, and keys reach the app as if the mail were part of the page.
 */
export function showMailInFrame(
  iframe: HTMLIFrameElement,
  mail: { readonly html: string; readonly readLook: () => HostLook },
  onShown: (shown: ShownMail) => void,
): () => void {
  const doc = iframe.contentDocument;
  if (doc === null) return () => undefined;
  const frameDoc = buildFrameDocument(mail.html, readHostFonts(mail.readLook().fontFamily));
  const recheckedSrcs = new Set<string>();
  const ctrl = createFrameController(iframe, doc, mail.readLook, onShown);
  let sizeWatcher:
    | { readonly stop: () => void; readonly allowHeightRecheck: () => void }
    | undefined;
  let listeners: AbortController | undefined;
  const stopWatching = () => {
    ctrl.clearSettle();
    sizeWatcher?.stop();
    listeners?.abort();
  };
  const onImageLoad = (image: HTMLImageElement) => {
    sizeWatcher?.allowHeightRecheck();
    return handleFrameImageLoad(doc, image, {
      isDesigned: ctrl.isDesigned(),
      recheckedSrcs,
      recheckIfDesigned: ctrl.recheckIfDesigned,
      render,
    });
  };
  const onImageError = (image: HTMLImageElement) => {
    sizeWatcher?.allowHeightRecheck();
    ctrl.recheckIfDesigned(image);
  };
  const render = () => {
    stopWatching();
    const initialHeight = iframe.clientHeight;
    ctrl.resetTo(writeFrameLook(iframe, doc, frameDoc, mail.readLook()));
    ctrl.measure();
    listeners = new AbortController();
    const { signal } = listeners;
    const sizeCallbacks = {
      measure: ctrl.measure,
      onWidthChange: ctrl.onWidthChange,
      initialHeight,
    };
    const frameCallbacks = {
      measure: ctrl.measure,
      onImageLoad,
      onImageError,
    };
    sizeWatcher = watchFrameSize(iframe, doc, sizeCallbacks, signal);
    attachFrameListeners(iframe, doc, frameCallbacks, signal);
  };
  render();
  return stopWatching;
}
