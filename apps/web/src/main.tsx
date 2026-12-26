import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { showFocusRingsForKeysOnly } from "./lib/focusRings.ts";
import { isMacDark, paintLook, readLook, resolveAppearance } from "./lib/look.ts";

import "./index.css";

const rootElement = document.getElementById("root");
if (rootElement) {
  const look = readLook();
  paintLook(look.theme, resolveAppearance(look.appearance, isMacDark()));
  showFocusRingsForKeysOnly();
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
