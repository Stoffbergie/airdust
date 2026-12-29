const FOLD: KeyframeAnimationOptions = {
  duration: 200,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

interface IconPlace {
  readonly x: number;
  readonly y: number;
}

interface SidebarPlace {
  readonly width: number;
  readonly icons: ReadonlyMap<string, IconPlace>;
}

let placeBefore: SidebarPlace | null = null;
let running: ReadonlyArray<Animation> = [];

function findAll(selector: string): ReadonlyArray<HTMLElement> {
  return [...document.querySelectorAll<HTMLElement>(selector)];
}

function findIconPlace(row: HTMLElement): IconPlace {
  const box = (row.querySelector("svg, img") ?? row).getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function readSidebarPlace(): SidebarPlace {
  const rows = findAll(".airdust-sidebar [data-fold]");
  return {
    width: document.querySelector(".airdust-sidebar")?.getBoundingClientRect().width ?? 0,
    icons: new Map(rows.map((row) => [row.dataset["fold"] ?? "", findIconPlace(row)])),
  };
}

function glideIcon(row: HTMLElement, from: IconPlace, to: IconPlace): Animation {
  const start = `translate(${String(from.x - to.x)}px, ${String(from.y - to.y)}px)`;
  return row.animate([{ transform: start }, { transform: "none" }], FOLD);
}

/** Keeps a style for as long as the sidebar moves. */
function hold(element: HTMLElement, style: Keyframe): Animation {
  return element.animate([style, style], FOLD);
}

/** Remembers how the sidebar stands. Call it right before the sidebar folds or opens. */
export function startSidebarFold(): void {
  if (window.matchMedia(REDUCED_MOTION).matches) return;
  placeBefore = readSidebarPlace();
}

/** Glides the sidebar from how it stood to how it stands now. */
export function glideSidebar(): void {
  const before = placeBefore;
  placeBefore = null;
  if (before === null) return;
  for (const animation of running) animation.cancel();
  const after = readSidebarPlace();
  const icons = findAll(".airdust-sidebar [data-fold]").flatMap((row) => {
    const id = row.dataset["fold"] ?? "";
    const from = before.icons.get(id);
    const to = after.icons.get(id);
    return from === undefined || to === undefined ? [] : [{ row, from, to }];
  });
  const fittingRails = findAll(".airdust-folded-rows").filter(
    (rail) => rail.scrollHeight <= rail.clientHeight,
  );
  running = [
    ...findAll(".airdust-window").map((element) =>
      element.animate([{ "--sidebar-width": `${String(before.width)}px`, offset: 0 }], FOLD),
    ),
    ...icons.map(({ row, from, to }) => glideIcon(row, from, to)),
    ...findAll(".airdust-fold-in").map((element) => element.animate({ opacity: [0, 1] }, FOLD)),
    ...fittingRails.map((element) => hold(element, { overflow: "visible" })),
    ...findAll(".airdust-sidebar .airdust-hover-glide").map((element) =>
      hold(element, { visibility: "hidden" }),
    ),
    ...findAll(".airdust-sidebar-divider").map((element) =>
      hold(element, { pointerEvents: "none" }),
    ),
  ];
}
