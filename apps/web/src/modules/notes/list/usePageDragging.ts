import { type DragEvent, useState } from "react";

import { movePage } from "../noteActions.ts";
import { type PageRow, readPagePlace } from "./pageTree.ts";

/** Marks the part of the list that takes a page out of the one it is inside of. */
export const TAKE_OUT_ID = "take-out";

interface DraggedPage {
  readonly id: string;
  /** The page it is inside of now. */
  readonly parent: PageRow | undefined;
  readonly targetIds: ReadonlySet<string>;
}

function readRowId({ target }: DragEvent): string | undefined {
  const row = target instanceof Element ? target.closest<HTMLElement>("[data-row-id]") : null;
  return row?.dataset["rowId"];
}

/** Drags a page in the list onto another one to put it inside, or out of the one it is inside of. */
export function usePageDragging(rows: ReadonlyArray<PageRow>) {
  const [dragged, setDragged] = useState<DraggedPage>();
  const [overId, setOverId] = useState<string>();
  const findTarget = (event: DragEvent) => {
    const id = readRowId(event);
    return id !== undefined && dragged?.targetIds.has(id) === true ? id : undefined;
  };
  const end = () => {
    setDragged(undefined);
    setOverId(undefined);
  };
  return {
    dragged,
    overId,
    handlers: {
      onDragStart: (event: DragEvent) => {
        const id = readRowId(event);
        const index = rows.findIndex((row) => row.id === id);
        if (id === undefined || index === -1) return;
        event.dataTransfer.effectAllowed = "move";
        const { path, targets } = readPagePlace(rows, index);
        const parent = path.at(-1);
        const ids = targets.map((target) => target.id).filter((target) => target !== parent?.id);
        setDragged({ id, parent, targetIds: new Set([...ids, TAKE_OUT_ID]) });
      },
      onDragOver: (event: DragEvent) => {
        const target = findTarget(event);
        setOverId(target);
        if (target !== undefined) event.preventDefault();
      },
      onDragLeave: ({ currentTarget, relatedTarget }: DragEvent) => {
        const isStillInside =
          relatedTarget instanceof Node && currentTarget.contains(relatedTarget);
        if (!isStillInside) setOverId(undefined);
      },
      onDrop: (event: DragEvent) => {
        const target = findTarget(event);
        end();
        if (dragged === undefined || target === undefined) return;
        event.preventDefault();
        movePage(dragged.id, target === TAKE_OUT_ID ? undefined : target);
      },
      onDragEnd: end,
    },
  };
}
