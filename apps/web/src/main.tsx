import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { showFocusRingsForTabOnly } from "./lib/focusRings.ts";

import "./index.css";

const rootElement = document.getElementById("root");
if (rootElement) {
  showFocusRingsForTabOnly();
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
