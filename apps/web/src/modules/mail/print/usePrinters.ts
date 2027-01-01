import { useEffect, useState } from "react";

import { type DesktopPrinter, listDesktopPrinters } from "../../../window/desktopHost.ts";

/** The printers of this Mac, the usual one first. Undefined while they are being looked up. */
export function usePrinters(): ReadonlyArray<DesktopPrinter> | undefined {
  const [printers, setPrinters] = useState<ReadonlyArray<DesktopPrinter>>();
  useEffect(() => {
    let isCurrent = true;
    void listDesktopPrinters()
      .catch(() => [])
      .then((found) => {
        if (isCurrent) setPrinters(found);
      });
    return () => {
      isCurrent = false;
    };
  }, []);
  return printers;
}
