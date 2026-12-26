import { useEffect, useRef, useState } from "react";

const DRAWER_WIDTH_STORAGE_KEY = "airdust.calendarDrawerWidth";
const DEFAULT_DRAWER_WIDTH = 388;
export const MIN_DRAWER_WIDTH = 300;
export const MAX_DRAWER_WIDTH = 720;

function readSavedDrawerWidth(): number {
  try {
    const raw = window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
    const parsed = raw !== null ? Number(raw) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, Math.round(parsed)));
    }
  } catch {
    return DEFAULT_DRAWER_WIDTH;
  }
  return DEFAULT_DRAWER_WIDTH;
}

function clampDrawerWidth(rawWidth: number): number {
  const maxAllowed = Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, window.innerWidth - 64));
  return Math.max(MIN_DRAWER_WIDTH, Math.min(maxAllowed, Math.round(rawWidth)));
}

function saveDrawerWidth(width: number): void {
  try {
    window.localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(width));
  } catch {
    void 0;
  }
}

/** Width of the event drawer, remembered between sessions. Closing it ends a resize. */
export function useResizableDrawerWidth(isOpen: boolean) {
  const [widthPx, setWidthPx] = useState<number>(readSavedDrawerWidth);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    return () => cleanupRef.current?.();
  }, [isOpen]);

  const startResize = (startX: number) => {
    cleanupRef.current?.();
    const initialWidth = widthPx;
    const onMove = (moveEvent: PointerEvent) => {
      setWidthPx(clampDrawerWidth(initialWidth + (startX - moveEvent.clientX)));
    };
    const finish = (endEvent: PointerEvent) => {
      cleanup();
      const finalWidth = clampDrawerWidth(initialWidth + (startX - endEvent.clientX));
      setWidthPx(finalWidth);
      saveDrawerWidth(finalWidth);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const stepResize = (deltaPx: number) => {
    const next = clampDrawerWidth(widthPx + deltaPx);
    setWidthPx(next);
    saveDrawerWidth(next);
  };

  return { widthPx, startResize, stepResize };
}
