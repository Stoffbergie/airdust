/** How one mail was fitted to the page, so the PDF matches the preview. */
export interface MailFit {
  readonly scale: number;
  readonly html?: string | undefined;
}

interface ClipBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface ClipState {
  readonly flow: ReadonlyArray<ClipBox> | null;
  readonly positioned: ReadonlyArray<ClipBox> | null;
}

const CLIPPING_OVERFLOW = new Set(["hidden", "clip", "scroll", "auto"]);

function intersectBox(a: ClipBox, b: ClipBox): ClipBox | null {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  return right > left && bottom > top ? { left, right, top, bottom } : null;
}

function intersectLists(
  current: ReadonlyArray<ClipBox>,
  added: ReadonlyArray<ClipBox>,
): ReadonlyArray<ClipBox> {
  const out: Array<ClipBox> = [];
  for (const existing of current) {
    for (const box of added) {
      const hit = intersectBox(existing, box);
      if (hit !== null) out.push(hit);
    }
  }
  return out;
}

function clipRect(rect: DOMRect, clips: ReadonlyArray<ClipBox> | null): ReadonlyArray<ClipBox> {
  if (rect.width <= 0 || rect.height <= 0) return [];
  const box: ClipBox = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  return clips === null ? [box] : intersectLists(clips, [box]);
}

function ownClipBoxes(element: Element, xClip: boolean, yClip: boolean): ReadonlyArray<ClipBox> {
  const boxes: Array<ClipBox> = [];
  for (const rect of element.getClientRects()) {
    boxes.push({
      left: xClip ? rect.left : -Infinity,
      right: xClip ? rect.right : Infinity,
      top: yClip ? rect.top : -Infinity,
      bottom: yClip ? rect.bottom : Infinity,
    });
  }
  return boxes;
}

function nextClips(
  current: ReadonlyArray<ClipBox> | null,
  element: Element,
  style: CSSStyleDeclaration,
): ReadonlyArray<ClipBox> | null {
  const xClip = CLIPPING_OVERFLOW.has(style.overflowX);
  const yClip = CLIPPING_OVERFLOW.has(style.overflowY);
  if (!xClip && !yClip) return current;
  const boxes = ownClipBoxes(element, xClip, yClip);
  if (boxes.length === 0) return [];
  return current === null ? boxes : intersectLists(current, boxes);
}

function clipsForPosition(position: string, clips: ClipState): ReadonlyArray<ClipBox> | null {
  if (position === "fixed") return null;
  return position === "absolute" ? clips.positioned : clips.flow;
}

function walkClipped(
  parent: ParentNode,
  view: Window,
  clips: ClipState,
  visit: (element: Element, visibleClips: ReadonlyArray<ClipBox> | null) => void,
): void {
  for (const child of parent.children) {
    const style = view.getComputedStyle(child);
    if (style.display === "none") continue;
    const ownClip = clipsForPosition(style.position, clips);
    visit(child, ownClip);
    const flow = nextClips(ownClip, child, style);
    const isContaining = style.position !== "static" || style.transform !== "none";
    const positioned = isContaining ? flow : clips.positioned;
    if (flow?.length === 0 && positioned?.length === 0) continue;
    walkClipped(child, view, { flow, positioned }, visit);
  }
}

function clampSingleImage(img: HTMLImageElement, limit: number): boolean {
  const oldRect = img.getBoundingClientRect();
  if (oldRect.width <= limit || oldRect.height <= 0) return false;
  const prevValue = img.style.getPropertyValue("max-width");
  const prevPriority = img.style.getPropertyPriority("max-width");
  img.style.setProperty("max-width", "100%", "important");
  const newRect = img.getBoundingClientRect();
  if (newRect.width <= 0 || newRect.width >= oldRect.width - 1) {
    if (prevValue !== "") img.style.setProperty("max-width", prevValue, prevPriority);
    else img.style.removeProperty("max-width");
    return false;
  }
  const isNatural =
    img.naturalWidth > 0 &&
    img.naturalHeight > 0 &&
    Math.abs(oldRect.width / oldRect.height - img.naturalWidth / img.naturalHeight) < 0.05;
  const height = isNatural
    ? "auto"
    : `${String((oldRect.height * newRect.width) / oldRect.width)}px`;
  img.style.setProperty("height", height, "important");
  return true;
}

function clampWideImages(shadow: ShadowRoot, limit: number, view: Window): boolean {
  let didClamp = false;
  const initial: ClipState = { flow: null, positioned: null };
  walkClipped(shadow, view, initial, (element, clips) => {
    if (element.tagName !== "IMG") return;
    const img = element as HTMLImageElement;
    const visible = clipRect(img.getBoundingClientRect(), clips);
    const widest = visible.reduce((max, box) => Math.max(max, box.right - box.left), 0);
    if (widest <= limit) return;
    if (clampSingleImage(img, limit)) didClamp = true;
  });
  return didClamp;
}

function measureMailWidth(mail: HTMLElement, view: Window): number {
  let widest = Math.max(mail.clientWidth, mail.scrollWidth);
  const shadow = mail.firstElementChild?.shadowRoot;
  if (!shadow) return widest;
  const mailLeft = mail.getBoundingClientRect().left;
  const initial: ClipState = { flow: null, positioned: null };
  walkClipped(shadow, view, initial, (element, clips) => {
    for (const rect of element.getClientRects()) {
      for (const box of clipRect(rect, clips)) {
        const width = box.right - box.left;
        if (width > widest) widest = width;
        const leftOverflow = mailLeft - box.left;
        if (leftOverflow > 0) widest = Math.max(widest, mail.clientWidth + leftOverflow);
      }
    }
  });
  return widest;
}

/** Shrinks each mail that is wider than the page until it fits. Returns how each mail was fitted. */
export function fitMailsToPage(doc: Document): ReadonlyArray<MailFit> {
  const view = doc.defaultView;
  return [...doc.querySelectorAll<HTMLElement>(".mail")].map((mail) => {
    mail.style.zoom = "";
    if (mail.clientWidth <= 0 || view === null) return { scale: 1 };
    const shadow = mail.firstElementChild?.shadowRoot;
    const didClamp = shadow ? clampWideImages(shadow, mail.clientWidth, view) : false;
    if (didClamp) mail.dataset["clamped"] = "1";
    const scale = Math.min(1, mail.clientWidth / measureMailWidth(mail, view));
    if (scale < 1) mail.style.zoom = String(scale);
    return (didClamp || mail.dataset["clamped"] === "1") && shadow
      ? { scale, html: shadow.innerHTML }
      : { scale };
  });
}
