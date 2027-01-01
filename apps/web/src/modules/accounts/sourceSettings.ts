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
import type { ChatSourceId, ConfiguredSourceId, SourcePartView } from "@airdust/contracts";

import { describeFailure, type FailureNotice, showFailure } from "../../window/notices.ts";

type PartedSource = ChatSourceId | "notes" | "reminders";

interface PendingPartToggle {
  readonly isOn: boolean;
  readonly seq: number;
}

interface LoadedPartsState {
  readonly sourceId: PartedSource;
  readonly revision: number;
  readonly attempt: number;
  readonly parts?: ReadonlyArray<SourcePartView> | undefined;
  readonly loadError?: FailureNotice | undefined;
  readonly isRetrying?: boolean | undefined;
}

interface PartToggleRefs {
  readonly activeSourceRef: RefObject<PartedSource>;
  readonly confirmedRef: RefObject<ReadonlyArray<SourcePartView> | undefined>;
  readonly pendingRef: RefObject<Map<string, PendingPartToggle>>;
  readonly partSeqRef: RefObject<Map<string, number>>;
  readonly savedSeqRef: RefObject<number>;
  readonly fetchSeqRef: RefObject<number>;
  readonly setLoaded: Dispatch<SetStateAction<LoadedPartsState>>;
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

function revertPartFromConfirmed(
  sourceId: PartedSource,
  partId: string,
  seq: number,
  refs: PartToggleRefs,
): void {
  if (refs.activeSourceRef.current !== sourceId) return;
  if (refs.pendingRef.current.has(partId) || refs.partSeqRef.current.get(partId) !== seq) return;
  const confirmed = refs.confirmedRef.current?.find((part) => part.id === partId);
  if (confirmed === undefined) return;
  refs.setLoaded((current) => ({
    ...current,
    sourceId,
    parts: replacePartFlag(current.parts, partId, confirmed.isOn),
  }));
}

async function commitPartToggle(
  sourceId: PartedSource,
  toggle: { readonly partId: string; readonly enabled: boolean; readonly seq: number },
  refs: PartToggleRefs,
): Promise<boolean> {
  const { partId, enabled, seq } = toggle;
  const { activeSourceRef, confirmedRef, pendingRef, savedSeqRef, fetchSeqRef, setLoaded } = refs;
  try {
    await callDaemonRpc("sources.setPartEnabled", { sourceId, partId, enabled });
    if (activeSourceRef.current !== sourceId || pendingRef.current.get(partId)?.seq !== seq) {
      return true;
    }
    pendingRef.current.delete(partId);
    savedSeqRef.current += 1;
    confirmedRef.current = confirmedRef.current?.map((part) =>
      part.id === partId ? { ...part, isOn: enabled } : part,
    );
    return true;
  } catch (error: unknown) {
    showFailure(error, "This could not be changed");
    if (activeSourceRef.current !== sourceId || pendingRef.current.get(partId)?.seq !== seq) {
      return false;
    }
    pendingRef.current.delete(partId);
    const fetchSeq = ++fetchSeqRef.current;
    const savedAtStart = savedSeqRef.current;
    try {
      const next = await callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", {
        sourceId,
      });
      if (activeSourceRef.current !== sourceId) return false;
      if (fetchSeqRef.current !== fetchSeq || savedSeqRef.current !== savedAtStart) {
        revertPartFromConfirmed(sourceId, partId, seq, refs);
        return false;
      }
      confirmedRef.current = next;
      setLoaded((current) => ({
        ...current,
        sourceId,
        parts: applyPendingToggles(next, pendingRef.current),
        loadError: undefined,
      }));
    } catch {
      revertPartFromConfirmed(sourceId, partId, seq, refs);
    }
    return false;
  }
}

function fetchPartsList(
  query: { readonly sourceId: PartedSource; readonly revision: number; readonly attempt: number },
  refs: PartToggleRefs,
  isCurrent: () => boolean,
): void {
  const { sourceId, revision, attempt } = query;
  const fetchSeq = ++refs.fetchSeqRef.current;
  const savedAtStart = refs.savedSeqRef.current;
  callDaemonRpc<ReadonlyArray<SourcePartView>>("sources.listParts", { sourceId })
    .then((next) => {
      if (!isCurrent() || refs.activeSourceRef.current !== sourceId) return;
      if (refs.fetchSeqRef.current !== fetchSeq || refs.savedSeqRef.current !== savedAtStart) {
        return;
      }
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
      const loadError = describeFailure(
        error,
        "Try again in a moment",
        "Airdust said “Could not load this list”.",
      );
      refs.setLoaded((current) =>
        current.sourceId === sourceId && current.parts !== undefined
          ? { ...current, isRetrying: false }
          : { sourceId, revision, attempt, loadError, isRetrying: false },
      );
    });
}

function usePartToggleRefs(
  sourceId: PartedSource,
  setLoaded: Dispatch<SetStateAction<LoadedPartsState>>,
) {
  const activeSourceRef = useRef<PartedSource>(sourceId);
  const confirmedRef = useRef<ReadonlyArray<SourcePartView> | undefined>(undefined);
  const pendingRef = useRef<Map<string, PendingPartToggle>>(new Map());
  const partSeqRef = useRef<Map<string, number>>(new Map());
  const seqRef = useRef(0);
  const savedSeqRef = useRef(0);
  const fetchSeqRef = useRef(0);
  const refsRef = useRef<PartToggleRefs>({
    activeSourceRef,
    confirmedRef,
    pendingRef,
    partSeqRef,
    savedSeqRef,
    fetchSeqRef,
    setLoaded,
  });
  return { refsRef, seqRef };
}

function commitExclusivePart(args: {
  readonly sourceId: PartedSource;
  readonly partId: string;
  readonly allPartIds: ReadonlyArray<string>;
  readonly refs: PartToggleRefs;
  readonly nextSeq: () => number;
}): Promise<boolean> {
  const { sourceId, partId, allPartIds, refs, nextSeq } = args;
  const commits = allPartIds.map((id) => {
    const enabled = id === partId;
    const seq = nextSeq();
    refs.pendingRef.current.set(id, { isOn: enabled, seq });
    refs.partSeqRef.current.set(id, seq);
    return commitPartToggle(sourceId, { partId: id, enabled, seq }, refs);
  });
  refs.setLoaded((current) => ({
    ...current,
    sourceId,
    parts: current.parts?.map((part) => ({ ...part, isOn: part.id === partId })),
  }));
  return Promise.all(commits).then((results) => results.every(Boolean));
}

/**
 * The channels, folders or lists of a source, including the ones that are switched off. A switch
 * moves at once, and moves back when the change is refused.
 */
export function useSourceParts(sourceId: PartedSource, revision: number) {
  const [loaded, setLoaded] = useState<LoadedPartsState>({ sourceId, revision: -1, attempt: 0 });
  const [attempt, setAttempt] = useState(0);
  const { refsRef, seqRef } = usePartToggleRefs(sourceId, setLoaded);

  useEffect(() => {
    const refs = refsRef.current;
    if (refs.activeSourceRef.current !== sourceId) {
      refs.activeSourceRef.current = sourceId;
      refs.confirmedRef.current = undefined;
      refs.pendingRef.current.clear();
      refs.partSeqRef.current.clear();
    }
    let isCurrent = true;
    fetchPartsList({ sourceId, revision, attempt }, refs, () => isCurrent);
    return () => {
      isCurrent = false;
    };
  }, [sourceId, revision, attempt, refsRef]);

  const retry = useCallback(() => {
    setLoaded((current) => ({ ...current, sourceId, isRetrying: true }));
    setAttempt((current) => current + 1);
  }, [sourceId]);

  const setPartOn = useCallback(
    (partId: string, enabled: boolean) => {
      const refs = refsRef.current;
      const seq = ++seqRef.current;
      refs.pendingRef.current.set(partId, { isOn: enabled, seq });
      refs.partSeqRef.current.set(partId, seq);
      setLoaded((current) => ({
        ...current,
        sourceId,
        parts: replacePartFlag(current.parts, partId, enabled),
      }));
      void commitPartToggle(sourceId, { partId, enabled, seq }, refs);
    },
    [sourceId, refsRef, seqRef],
  );

  const enableSinglePart = useCallback(
    (partId: string, allPartIds: ReadonlyArray<string>): Promise<boolean> =>
      commitExclusivePart({
        sourceId,
        partId,
        allPartIds,
        refs: refsRef.current,
        nextSeq: () => ++seqRef.current,
      }),
    [sourceId, refsRef, seqRef],
  );

  const isSameSource = loaded.sourceId === sourceId;
  return {
    parts: isSameSource ? loaded.parts : undefined,
    loadError: isSameSource ? loaded.loadError : undefined,
    isRetrying: isSameSource && loaded.isRetrying === true,
    retry,
    setPartOn,
    enableSinglePart,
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
    showFailure(error, "This could not be changed");
    return false;
  }
}
