const FOLD_MS = 200;
const FOLD_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

interface IconPlace {
  readonly x: number;
  readonly y: number;
}

let placesBefore: ReadonlyMap<string, IconPlace> | null = null;
let settling: number | undefined;

function listRows(): ReadonlyArray<HTMLElement> {
  return [...document.querySelectorAll<HTMLElement>(".airdust-sidebar [data-fold]")];
}

function findIconPlace(row: HTMLElement): IconPlace {
  const box = (row.querySelector("svg, img") ?? row).getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** Remembers where the sidebar icons stand. Call it right before the sidebar folds or opens. */
export function startSidebarFold(): void {
  if (window.matchMedia(REDUCED_MOTION).matches) return;
  placesBefore = new Map(listRows().map((row) => [row.dataset["fold"] ?? "", findIconPlace(row)]));
  document.documentElement.dataset["sidebarMoving"] = "true";
  window.clearTimeout(settling);
  settling = window.setTimeout(() => {
    delete document.documentElement.dataset["sidebarMoving"];
  }, FOLD_MS + 50);
}

/** Glides every sidebar icon from where it stood to its new place. */
export function glideSidebarIcons(): void {
  const before = placesBefore;
  placesBefore = null;
  if (before === null) return;
  const moves = listRows().flatMap((row) => {
    const from = before.get(row.dataset["fold"] ?? "");
    if (from === undefined) return [];
    const to = findIconPlace(row);
    return [{ row, x: from.x - to.x, y: from.y - to.y }];
  });
  for (const { row, x, y } of moves) {
    row.animate(
      [{ transform: `translate(${String(x)}px, ${String(y)}px)` }, { transform: "none" }],
      {
        duration: FOLD_MS,
        easing: FOLD_EASING,
      },
    );
  }
}
