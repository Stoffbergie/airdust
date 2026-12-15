import "@fontsource-variable/hanken-grotesk";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { SetupGate } from "./components/SetupGate.tsx";

import "./index.css";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry.ts";

const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <AppAtomRegistryProvider>
        <SetupGate>
          <App />
        </SetupGate>
      </AppAtomRegistryProvider>
    </StrictMode>,
  );
}
