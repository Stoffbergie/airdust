import { toast } from "@ui-sdk/react/toast";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ConfiguredSourceId, SourcePartView } from "@airdust/contracts";

type PartedSource = "teams" | "slack" | "notes" | "reminders";

interface PendingPartToggle {
  readonly isOn: boolean;
  readonly seq: number;
}

interface LoadedPartsState {
  readonly sourceId: PartedSource;
  readonly revision: number;
  readonly attempt: number;
  readonly parts?: ReadonlyArray<SourcePartView> | undefined;
  readonly loadError?: string | undefined;
  readonly isRetrying?: boolean | undefined;
}

interface PartToggleRefs {
  readonly confirmedRef: RefObject<ReadonlyArray<SourcePartView> | undefined>;
  readonly pendingRef: RefObject<Map<string, PendingPartToggle>>;
  readonly setLoaded: Dispatch<SetStateAction<LoadedPartsState>>;
}

function showFailure(error: unknown): void {
  toast(error instanceof Error ? error.message : "This could not be changed");
}

function applyPendingToggles(
  list: ReadonlyArray<SourcePartView>,
  pending: ReadonlyMap<string, PendingPartToggle>,
): ReadonlyArray<SourcePartView> {
  if (pending.size === 0) return list;
  return list.map((part) => {
    const choice = pending.get(part.id);
    return choice === undefined ? part : { ...part, isOn: choice.isOn };
  });
}

function replacePartFlag(
  parts: ReadonlyArray<SourcePartView> | undefined,
  partId: string,
  isOn: boolean,
): ReadonlyArray<SourcePartView> {
  return parts?.map((part) => (part.id === partId ? { ...part, isOn } : part)) ?? [];
}

async function commitPartToggle(
  sourceId: PartedSource,
  toggle: { readonly partId: string; readonly enabled: boolean; readonly seq: number },
  refs: PartToggleRefs,
): Promise<void> {
  const { partId, enabled, seq } = toggle;
  const { confirmedRef, pendingRef, setLoaded } = refs;
  try {
    await callDaemonRpc("sources.setPartEnabled", { sourceId, partId, enabled });
    if (pendingRef.current.get(partId)?.seq !== seq) return;
    pendingRef.current.delete(partId);
    confirmedRef.current = confirmedRef.current?.map((part) =>
      part.id === partId ? { ...part, isOn: enabled } : part,
    );
  } catch (error: unknown) {
    showFailure(error);
    if (pendingRef.current.get(partId)?.seq !== seq) return;
    pendingRef.current.delete(partId);
    try {
      const next = await callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", {
        sourceId,
      });
      confirmedRef.current = next;
      setLoaded((current) => ({
        ...current,
        sourceId,
        parts: applyPendingToggles(next, pendingRef.current),
        loadError: undefined,
      }));
    } catch {
      if (pendingRef.current.has(partId)) return;
      const confirmed = confirmedRef.current?.find((part) => part.id === partId);
      if (confirmed !== undefined) {
        setLoaded((current) => ({
          ...current,
          sourceId,
          parts: replacePartFlag(current.parts, partId, confirmed.isOn),
        }));
      }
    }
  }
}

function fetchPartsList(
  query: { readonly sourceId: PartedSource; readonly revision: number; readonly attempt: number },
  refs: PartToggleRefs,
  isCurrent: () => boolean,
): void {
  const { sourceId, revision, attempt } = query;
  callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", { sourceId })
    .then((next) => {
      if (!isCurrent()) return;
      refs.confirmedRef.current = next;
      refs.setLoaded({
        sourceId,
        revision,
        attempt,
        parts: applyPendingToggles(next, refs.pendingRef.current),
        isRetrying: false,
      });
    })
    .catch((error: unknown) => {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : "Try again in a moment";
      refs.setLoaded((current) =>
        current.sourceId === sourceId && current.parts !== undefined
          ? { ...current, isRetrying: false }
          : { sourceId, revision, attempt, loadError: message, isRetrying: false },
      );
    });
}

/**
 * The channels, folders or lists of a source, including the ones that are switched off. A switch
 * moves at once, and moves back when the change is refused.
 */
export function useSourceParts(sourceId: PartedSource, revision: number) {
  const [loaded, setLoaded] = useState<LoadedPartsState>({
    sourceId,
    revision: -1,
    attempt: 0,
  });
  const [attempt, setAttempt] = useState(0);
  const activeSourceRef = useRef<PartedSource>(sourceId);
  const confirmedRef = useRef<ReadonlyArray<SourcePartView> | undefined>(undefined);
  const pendingRef = useRef<Map<string, PendingPartToggle>>(new Map());
  const seqRef = useRef(0);

  useEffect(() => {
    if (activeSourceRef.current !== sourceId) {
      activeSourceRef.current = sourceId;
      confirmedRef.current = undefined;
      pendingRef.current.clear();
    }
    let isCurrent = true;
    fetchPartsList(
      { sourceId, revision, attempt },
      { confirmedRef, pendingRef, setLoaded },
      () => isCurrent,
    );
    return () => {
      isCurrent = false;
    };
  }, [sourceId, revision, attempt]);

  const retry = useCallback(() => {
    setLoaded((current) => ({ ...current, sourceId, isRetrying: true }));
    setAttempt((current) => current + 1);
  }, [sourceId]);

  const setPartOn = useCallback(
    (partId: string, enabled: boolean) => {
      const seq = ++seqRef.current;
      pendingRef.current.set(partId, { isOn: enabled, seq });
      setLoaded((current) => ({
        ...current,
        sourceId,
        parts: replacePartFlag(current.parts, partId, enabled),
      }));
      void commitPartToggle(
        sourceId,
        { partId, enabled, seq },
        { confirmedRef, pendingRef, setLoaded },
      );
    },
    [sourceId],
  );

  const isSameSource = loaded.sourceId === sourceId;
  return {
    parts: isSameSource ? loaded.parts : undefined,
    loadError: isSameSource ? loaded.loadError : undefined,
    isRetrying: isSameSource && loaded.isRetrying === true,
    retry,
    setPartOn,
  };
}

/** Switches a whole source off, or on again with the accounts it had. */
export async function setSourceOn(
  sourceId: ConfiguredSourceId,
  enabled: boolean,
): Promise<boolean> {
  try {
    await callDaemonRpc("sources.setEnabled", { sourceId, enabled });
    return true;
  } catch (error: unknown) {
    showFailure(error);
    return false;
  }
}
