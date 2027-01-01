import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { followWindowSteps } from "./modules/feedback/windowTrace.ts";
import { LinkMenu } from "./modules/links/LinkMenu.tsx";
import { isMacDark, paintLook, readLook, resolveAppearance } from "./modules/settings/look.ts";
import { showFocusRingsForKeysOnly } from "./ui/behaviour/focusRings.ts";
import { restorePaneWidths } from "./window/paneWidths.ts";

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
