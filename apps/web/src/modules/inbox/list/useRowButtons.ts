import { useState } from "react";

/** Knows which rows show their buttons, also once such a row has just left the list. */
export class RowButtons {
  private pointedId: string | null = null;
  private focusedId: string | null = null;

  pointAt(id: string | null): void {
    this.pointedId = id;
  }

  /** Takes the row that has the focus, which shows its buttons when the keyboard brought it. */
  focus(id: string | null, element: Element): void {
    this.focusedId = element.matches(":focus-visible") ? id : null;
  }

  blur(): void {
    this.focusedId = null;
  }

  areShownOn(id: string, row: HTMLElement | undefined): boolean {
    if (this.pointedId === id) return true;
    const isSelected = (row?.querySelector('[aria-selected="true"]') ?? null) !== null;
    return this.focusedId === id && isSelected;
  }
}

export function useRowButtons(): RowButtons {
  const [buttons] = useState(() => new RowButtons());
  return buttons;
}
