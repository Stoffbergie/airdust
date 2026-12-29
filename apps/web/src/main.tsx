import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { LinkMenu } from "./components/LinkMenu.tsx";
import { followWindowSteps } from "./lib/feedback/windowTrace.ts";
import { showFocusRingsForKeysOnly } from "./lib/focusRings.ts";
import { isMacDark, paintLook, readLook, resolveAppearance } from "./lib/look.ts";
import { restorePaneWidths } from "./lib/paneWidths.ts";

import "./index.css";

const rootElement = document.getElementById("root");
if (rootElement) {
  const look = readLook();
  paintLook(look.theme, resolveAppearance(look.appearance, isMacDark()));
  restorePaneWidths();
  followWindowSteps();
  showFocusRingsForKeysOnly();
  createRoot(rootElement).render(
    <StrictMode>
      <App />
      <LinkMenu />
    </StrictMode>,
  );
}
