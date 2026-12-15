import { LOCAL_MCP_INSTRUCTIONS, LOCAL_OPERATIONS } from "@teamdust/contracts";

import { renderGuide } from "./guide.ts";

export interface CliManifest {
  readonly version: string;
  readonly instructions: string;
  readonly guide: string;
  readonly operations: typeof LOCAL_OPERATIONS;
}

/** Builds the canonical CLI/MCP manifest embedded into the native Rust binary. */
export function buildCliManifest(): CliManifest {
  return {
    version: "2.0.0",
    instructions: LOCAL_MCP_INSTRUCTIONS,
    guide: renderGuide(),
    operations: LOCAL_OPERATIONS,
  };
}
