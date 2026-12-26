import { toast } from "@ui-sdk/react/toast";
import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ConfiguredSourceId, SourcePartView } from "@airdust/contracts";

type PartedSource = "teams" | "slack" | "notes" | "reminders";

function showFailure(error: unknown): void {
  toast(error instanceof Error ? error.message : "This could not be changed");
}

/**
 * The channels, folders or lists of a source, including the ones that are switched off. A switch
 * moves at once, and moves back when the change is refused.
 */
export function useSourceParts(sourceId: PartedSource, revision: number) {
  const [{ parts }, setLoaded] = useState<{
    readonly revision: number;
    readonly parts?: ReadonlyArray<SourcePartView>;
  }>({ revision: -1 });
  const confirmedRef = useRef<ReadonlyArray<SourcePartView> | undefined>(undefined);
  useEffect(() => {
    let isCurrent = true;
    callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", { sourceId })
      .then((next) => {
        if (!isCurrent) return;
        confirmedRef.current = next;
        setLoaded({ revision, parts: next });
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [sourceId, revision]);
  const setPartOn = useCallback(
    (partId: string, enabled: boolean) => {
      setLoaded((loaded) => ({
        ...loaded,
        parts:
          loaded.parts?.map((part) => (part.id === partId ? { ...part, isOn: enabled } : part)) ??
          [],
      }));
      void (async () => {
        try {
          await callDaemonRpc("sources.setPartEnabled", { sourceId, partId, enabled });
          confirmedRef.current = confirmedRef.current?.map((part) =>
            part.id === partId ? { ...part, isOn: enabled } : part,
          );
        } catch (error: unknown) {
          showFailure(error);
          try {
            const next = await callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", {
              sourceId,
            });
            confirmedRef.current = next;
            setLoaded((loaded) => ({ ...loaded, parts: next }));
          } catch {
            const confirmed = confirmedRef.current?.find((part) => part.id === partId);
            if (confirmed !== undefined) {
              setLoaded((loaded) => ({
                ...loaded,
                parts:
                  loaded.parts?.map((part) =>
                    part.id === partId ? { ...part, isOn: confirmed.isOn } : part,
                  ) ?? [],
              }));
            }
          }
        }
      })();
    },
    [sourceId],
  );
  return { parts, setPartOn };
}

/** Switches a whole source off, or on again with the accounts it had. */
export async function setSourceOn(sourceId: ConfiguredSourceId, enabled: boolean): Promise<void> {
  await callDaemonRpc("sources.setEnabled", { sourceId, enabled }).catch(showFailure);
}
