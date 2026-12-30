// @effect-diagnostics extendsNativeError:off globalDate:off nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

const LOOK_INTERVAL_MS = 40;
const DEFAULT_LOOK_MS = 5000;
const CLOSE_PRESSES = 4;

interface Place {
  readonly x: number;
  readonly y: number;
}

/** Why something on the page was not done, by the name the daemon has words for. */
export class PageRefusal extends Error {}

export function refusePage(reason: string): never {
  throw new PageRefusal(reason);
}

/** Looks again and again until there is something to see. */
export async function lookUntil<T>(
  look: () => Promise<T | undefined>,
  forMs = DEFAULT_LOOK_MS,
): Promise<T | undefined> {
  const deadline = Date.now() + forMs;
  for (;;) {
    const seen = await look();
    if (seen !== undefined && seen !== false) return seen;
    if (Date.now() >= deadline) return undefined;
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

/**
 * Reads and presses what the page of WhatsApp Web shows, as somebody with a mouse and a keyboard
 * would. What to find is written as the JavaScript that finds it on the page.
 */
export class WhatsAppPageHands {
  readonly contents: Electron.WebContents;

  constructor(contents: Electron.WebContents) {
    this.contents = contents;
  }

  async read<T>(code: string): Promise<T> {
    return (await this.contents.executeJavaScript(code, true)) as T;
  }

  has(element: string): Promise<boolean> {
    return this.read<boolean>(`Boolean(${element})`);
  }

  /**
   * The middle of an element once it stands still with nothing over it, as what just opened may
   * still be moving, and a menu that closes takes every press on the page until it is gone.
   */
  private async findStill(element: string): Promise<Place | undefined> {
    const place = await this.read<Place | null>(`(async () => {
      const middle = () => {
        const target = ${element};
        const box = target?.getBoundingClientRect();
        if (!box?.width) return null;
        const place = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const top = document.elementFromPoint(place.x, place.y);
        return target.contains(top) || top?.contains(target) ? place : null;
      };
      const before = middle();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const after = middle();
      const hasMoved = !before || !after || before.x !== after.x || before.y !== after.y;
      return hasMoved ? null : after;
    })()`);
    return place === null ? undefined : { x: Math.round(place.x), y: Math.round(place.y) };
  }

  /** Points at an element once it can be pressed. Returns where, or nothing when it cannot be. */
  async reach(element: string, forMs?: number): Promise<Place | undefined> {
    const place = await lookUntil(() => this.findStill(element), forMs);
    if (place === undefined) return undefined;
    this.contents.sendInputEvent({ type: "mouseMove", x: place.x - 2, y: place.y });
    this.contents.sendInputEvent({ type: "mouseMove", ...place });
    return place;
  }

  async pointAt(element: string, reason: string, forMs?: number): Promise<Place> {
    return (await this.reach(element, forMs)) ?? refusePage(reason);
  }

  async press(element: string, reason: string, forMs?: number): Promise<void> {
    this.click(await this.pointAt(element, reason, forMs));
  }

  click(place: Place): void {
    this.contents.sendInputEvent({ type: "mouseDown", ...place, button: "left", clickCount: 1 });
    this.contents.sendInputEvent({ type: "mouseUp", ...place, button: "left", clickCount: 1 });
  }

  /** Writes in a box, over what stands in it. */
  async write(box: string, text: string): Promise<void> {
    await this.read(`(() => { const box = ${box}; box?.focus(); box?.select?.(); })()`);
    await this.contents.insertText(text);
  }

  async waitFor(element: string, reason: string, forMs?: number): Promise<void> {
    const isThere = await lookUntil(async () => (await this.has(element)) || undefined, forMs);
    if (isThere === undefined) refusePage(reason);
  }

  /** Has the page take itself for the one in front, without which it counts nothing as read. */
  async whileLookedAt(run: () => Promise<void>): Promise<void> {
    const { debugger: protocol } = this.contents;
    protocol.attach("1.3");
    try {
      await protocol.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
      await run();
    } finally {
      protocol.detach();
    }
  }

  /** Closes whatever is open until `isClosed`, so that nothing that arrives there counts as read. */
  async closeUntil(isClosed: () => Promise<boolean>): Promise<void> {
    for (let presses = 0; presses < CLOSE_PRESSES && !(await isClosed()); presses += 1) {
      this.contents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      this.contents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await NodeTimersPromises.setTimeout(150);
    }
  }
}
