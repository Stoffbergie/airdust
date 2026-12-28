/** Where rows of accounts stand: in the pane of an agent, or among the fields of a dialog. */
export type AgentRowPlace = "pane" | "dialog";

/** The height of a row, and the room its icon takes, so that names stand under each other. */
export const ROW_CLASSES: Record<AgentRowPlace, { readonly row: string; readonly icon: string }> = {
  pane: { row: "min-h-[50px]", icon: "mr-3 w-6" },
  dialog: { row: "min-h-[44px]", icon: "mr-[27px] w-5" },
};
