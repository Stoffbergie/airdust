import { useState } from "react";

/** A page with its own number, so that the next one in its place starts anew. */
interface OpenedPage<Page> {
  readonly number: number;
  readonly page: Page;
}

interface Pile<Page> {
  readonly opened: ReadonlyArray<OpenedPage<Page>>;
  /** While the last one slides away. */
  readonly isLeaving: boolean;
}

/** Keeps which pages were opened in a pane, the last one in front. Each stays while it slides away. */
export function usePanePages<Page>() {
  const [pile, setPile] = useState<Pile<Page>>({ opened: [], isLeaving: false });
  const listStaying = ({ opened, isLeaving }: Pile<Page>) =>
    isLeaving ? opened.slice(0, -1) : opened;
  return {
    ...pile,
    open: (page: Page) =>
      setPile((now) => ({
        opened: [...listStaying(now), { number: (now.opened.at(-1)?.number ?? 0) + 1, page }],
        isLeaving: false,
      })),
    onBack: () =>
      setPile((now) => {
        const opened = listStaying(now);
        return { opened, isLeaving: opened.length > 0 };
      }),
    onLeft: () => setPile((now) => ({ opened: listStaying(now), isLeaving: false })),
  };
}
