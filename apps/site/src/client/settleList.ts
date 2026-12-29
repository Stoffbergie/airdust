import { turnToDust } from "./dustFlight.ts";
import { all, announce, DOUBLE_CLICK_MS, focusQuietly, isStill, one } from "./page.ts";
import { markSettled } from "./settledHits.ts";

const DUST_LANDS_AFTER_MS = 650;
const ROW_CLOSES_AFTER_MS = 420;
const NEXT_CLICK_WITHIN_MS = 600;
const SAME_SPOT_PX = 24;

type FillPile = (settledShare: number) => void;

const items = all(".item");
const list = one("#items");
const clear = one("#clear");
const undo = one("#put-back");
const title = one("#inbox-name");
let settled: Array<HTMLElement> = [];
let pileWait = 0;

function tickOf(item: HTMLElement): HTMLElement {
  return one(".ok", item);
}

function waitUnlessStill(act: () => void, delay: number): number {
  return window.setTimeout(act, isStill() ? 0 : delay);
}

function openItems(): ReadonlyArray<HTMLElement> {
  return items.filter((item) => !settled.includes(item));
}

function showClear(): void {
  if (openItems().length > 0) {
    return;
  }
  const isWaiting = document.activeElement === title;
  list.hidden = true;
  clear.hidden = false;
  if (isWaiting) {
    focusQuietly(one("strong", clear));
  }
}

function bringBack(item: HTMLElement): void {
  item.classList.remove("gone");
  item.inert = false;
  markSettled("list", one("b", item).textContent, false);
}

function isSameSpot(event: MouseEvent, before: MouseEvent): boolean {
  const moved = Math.hypot(event.clientX - before.clientX, event.clientY - before.clientY);
  return moved <= SAME_SPOT_PX;
}

/** The tick that is about to move up to where somebody clicks. */
function nextTickBelow(top: number): HTMLElement | undefined {
  return openItems()
    .map(tickOf)
    .find((tick) => tick.getBoundingClientRect().bottom > top);
}

function showCount(fillPile: FillPile, delay: number): void {
  const left = openItems().length;
  one("#left").textContent = left === 0 ? "" : String(left);
  undo.hidden = left === 0 || left === items.length;
  window.clearTimeout(pileWait);
  pileWait = waitUnlessStill(() => {
    fillPile(1 - left / items.length);
  }, delay);
  announce(`${left} left in the inbox`);
  if (left === 0) {
    focusQuietly(title);
    waitUnlessStill(showClear, ROW_CLOSES_AFTER_MS);
  }
}

function settle(item: HTMLElement): void {
  turnToDust(item, one("#pile"));
  settled.push(item);
  item.classList.add("gone");
  markSettled("list", one("b", item).textContent, true);
  const [next] = openItems();
  if (next !== undefined && item.contains(document.activeElement)) {
    focusQuietly(tickOf(next));
  }
  item.inert = true;
}

function startTicks(fillPile: FillPile): void {
  let tickedAt = Number.NEGATIVE_INFINITY;
  let ticked: MouseEvent | undefined;
  for (const item of items) {
    tickOf(item).addEventListener("click", (event) => {
      if (event.detail > 1 && performance.now() - tickedAt < DOUBLE_CLICK_MS) {
        return;
      }
      tickedAt = performance.now();
      if (event.isTrusted) {
        ticked = event;
      }
      settle(item);
      showCount(fillPile, DUST_LANDS_AFTER_MS);
    });
  }
  list.addEventListener("click", (event) => {
    const since = performance.now() - tickedAt;
    const isOnTick = event.target instanceof Element && event.target.closest(".ok") !== null;
    const isInTime = since >= DOUBLE_CLICK_MS && since <= NEXT_CLICK_WITHIN_MS;
    if (!isOnTick && isInTime && ticked !== undefined && isSameSpot(event, ticked)) {
      nextTickBelow(event.clientY)?.click();
    }
  });
  one("#settle").addEventListener("mousedown", (event) => {
    if (event.detail > 1) {
      event.preventDefault();
    }
  });
}

function undoLast(): void {
  const item = settled.pop();
  if (item === undefined) {
    return;
  }
  bringBack(item);
  if (settled.length === 0) {
    focusQuietly(tickOf(item));
  }
}

function bringAllBack(): void {
  settled = [];
  clear.hidden = true;
  list.hidden = false;
  for (const item of items) {
    bringBack(item);
  }
  focusQuietly(title);
}

/** Makes the short list turn to dust, row by row. */
export function startSettleList(fillPile: FillPile): void {
  startTicks(fillPile);
  undo.addEventListener("click", () => {
    undoLast();
    showCount(fillPile, 0);
  });
  one("#again").addEventListener("click", () => {
    bringAllBack();
    showCount(fillPile, 0);
  });
}
