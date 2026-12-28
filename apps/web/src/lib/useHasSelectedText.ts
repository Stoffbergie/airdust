import { type RefObject, useEffect, useState } from "react";

import { selectionIn } from "./writtenEditing.ts";

/** Whether some of the text in a text box is selected. */
export function useHasSelectedText(boxRef: RefObject<HTMLElement | null>): boolean {
  const [hasSelected, setHasSelected] = useState(false);
  useEffect(() => {
    const onChange = () => {
      const range = boxRef.current === null ? undefined : selectionIn(boxRef.current);
      setHasSelected(range !== undefined && !range.collapsed);
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [boxRef]);
  return hasSelected;
}
