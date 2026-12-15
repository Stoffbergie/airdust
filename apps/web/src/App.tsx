import { DEFAULT_SOCKET_NAME, loopbackDaemonAddress } from "@airdust/client-runtime/daemonAddress";
import { SourceKind } from "@airdust/contracts";

const DEV_ENDPOINT = loopbackDaemonAddress(47_291);

/** Placeholder root shell for the Airdust desktop renderer. */
export function App() {
  return (
    <main className="flex min-h-screen flex-col items-start justify-center bg-ground px-10 text-fg">
      <h1 className="text-2xl font-semibold tracking-tight">Airdust</h1>
      <p className="mt-2 text-sm text-fg-secondary">
        Scaffold ready. Local daemon target: {DEFAULT_SOCKET_NAME} ({DEV_ENDPOINT.target}).
      </p>
      <p className="mt-1 text-xs text-fg-secondary">
        Planned adapters: {SourceKind.literals.join(", ")}.
      </p>
    </main>
  );
}
