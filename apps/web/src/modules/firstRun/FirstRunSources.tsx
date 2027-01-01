import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { isChatSource } from "@airdust/shared/accounts/chatSources";

import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { ConfiguredSourceId } from "../../workspace/workspaceTypes.ts";
import { readSigningIn, useChatSignIns } from "../accounts/connect/useChatSignIn.ts";
import { setSourceOn, useSourceParts } from "../accounts/sourceSettings.ts";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { canOpenTile, isNewWhatsApp } from "./firstRunPopover.ts";
import { describeAddedApp, findOpenApp } from "./firstRunSignIn.ts";
import {
  buildFirstRunTiles,
  type FirstRunSourceItem,
  type FirstRunTileData,
} from "./firstRunSources.ts";
import { FirstRunSourceTile } from "./FirstRunSourceTile.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunSourcesProps {
  readonly ws: Workspace;
  readonly onContinue: () => void;
}

function useOpenSourcePopover() {
  const [openTile, setOpenTile] = useState<ConfiguredSourceId | null>(null);
  const mainRefs = useRef<Partial<Record<ConfiguredSourceId, HTMLElement | null>>>({});
  const moreRefs = useRef<Partial<Record<ConfiguredSourceId, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (openTile === null) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".first-run-tile.is-open") === null) setOpenTile(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      const closed = openTile;
      setOpenTile(null);
      (moreRefs.current[closed] ?? mainRefs.current[closed])?.focus();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [openTile]);

  return {
    openTile,
    closeOpen: () => setOpenTile(null),
    toggleOpen: (id: ConfiguredSourceId) => setOpenTile((current) => (current === id ? null : id)),
    focusTrigger: (id: ConfiguredSourceId) =>
      (moreRefs.current[id] ?? mainRefs.current[id])?.focus(),
    focusMain: (id: ConfiguredSourceId) => mainRefs.current[id]?.focus(),
    bindMainRef: (id: ConfiguredSourceId) => (node: HTMLElement | null) => {
      mainRefs.current[id] = node;
    },
    bindMoreRef: (id: ConfiguredSourceId) => (node: HTMLButtonElement | null) => {
      moreRefs.current[id] = node;
    },
  };
}

function shouldRestoreRetryFocus(
  openId: ConfiguredSourceId | null,
  retriedId: ConfiguredSourceId,
): boolean {
  if (openId === retriedId) return true;
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  return active instanceof Element && active.closest(`[data-source-tile="${retriedId}"]`) !== null;
}

function usePickerRetryFocus(
  tiles: ReadonlyArray<FirstRunTileData>,
  popover: ReturnType<typeof useOpenSourcePopover>,
) {
  const retryingTileRef = useRef<ConfiguredSourceId | null>(null);

  useEffect(() => {
    const openId = popover.openTile;
    if (openId !== null) {
      const openData = tiles.find((tile) => tile.id === openId);
      if (!canOpenTile(openData)) {
        popover.closeOpen();
        if (retryingTileRef.current === openId || document.activeElement === document.body) {
          popover.focusMain(openId);
        }
        if (retryingTileRef.current === openId) retryingTileRef.current = null;
        return;
      }
    }
    const retriedId = retryingTileRef.current;
    if (retriedId === null) return;
    const retriedTile = tiles.find((tile) => tile.id === retriedId);
    if (retriedTile === undefined || retriedTile.isRetrying === true) return;
    retryingTileRef.current = null;
    if (retriedTile.loadError === undefined && shouldRestoreRetryFocus(openId, retriedId)) {
      popover.focusTrigger(retriedId);
    }
  }, [tiles, popover]);

  return (id: ConfiguredSourceId) => {
    retryingTileRef.current = id;
  };
}

function usePartActivation() {
  const genRef = useRef<Record<"notes" | "reminders", number>>({ notes: 0, reminders: 0 });
  const [activating, setActivating] = useState<Partial<Record<"notes" | "reminders", number>>>({});

  const cancel = (id: "notes" | "reminders") => {
    genRef.current[id] += 1;
    setActivating((current) =>
      current[id] === undefined ? current : { ...current, [id]: undefined },
    );
  };

  const activateSingle = (
    tile: FirstRunTileData & { readonly id: "notes" | "reminders" },
    partId: string,
    partState: ReturnType<typeof useSourceParts>,
  ) => {
    const gen = ++genRef.current[tile.id];
    setActivating((current) => ({ ...current, [tile.id]: gen }));
    const allIds = tile.items.map((entry) => entry.id);
    void partState.enableSinglePart(partId, allIds).then(async (ok) => {
      if (ok && genRef.current[tile.id] === gen) await setSourceOn(tile.id, true);
      setActivating((current) =>
        current[tile.id] === gen ? { ...current, [tile.id]: undefined } : current,
      );
    });
  };

  const toggleItem = (
    tile: FirstRunTileData & { readonly id: "notes" | "reminders" },
    item: FirstRunSourceItem,
    next: boolean,
    partState: ReturnType<typeof useSourceParts>,
  ) => {
    if (next && !tile.isOn && activating[tile.id] === undefined) {
      activateSingle(tile, item.id, partState);
      return;
    }
    partState.setPartOn(item.id, next);
    const nextActiveCount = tile.items.filter((entry) =>
      entry.id === item.id ? next : entry.isOn,
    ).length;
    if (!next && nextActiveCount === 0) {
      cancel(tile.id);
      void setSourceOn(tile.id, false);
    }
  };

  return {
    isActivating: (id: "notes" | "reminders") => activating[id] !== undefined,
    cancel,
    toggleItem,
  };
}

function isMailSwitchedOff(ws: Workspace): boolean {
  return (
    ws.sourceConfigs?.mail.isOff === true ||
    ws.sources.find((source) => source.id === "mail")?.state === "off"
  );
}

function isMailDiscovering(ws: Workspace, isMailOff: boolean): boolean {
  return (
    ws.snapshot?.firstSyncPending === true &&
    !ws.accounts.some((account) => account.source === "mail") &&
    ws.permissions.fullDiskAccess !== "denied" &&
    !isMailOff
  );
}

function SourcesIntro({ note }: { readonly note: string | undefined }) {
  return (
    <header className="first-run-top">
      <DialogTitle className="first-run-title first-run-enter">Found on your Mac.</DialogTitle>
      <p
        aria-live="polite"
        className="first-run-subtitle first-run-enter"
        style={{ "--delay": "0.08s" } as CSSProperties}
      >
        {note ?? "Click anything you’d rather leave out, or open it to choose accounts."}
      </p>
    </header>
  );
}

/** Shows the apps found on this Mac so the person can exclude apps or pick individual accounts. */
export function FirstRunSources({ ws, onContinue }: FirstRunSourcesProps) {
  const popover = useOpenSourcePopover();
  const activation = usePartActivation();
  const notes = useSourceParts("notes", ws.revision);
  const reminders = useSourceParts("reminders", ws.revision);
  const signIns = useChatSignIns(ws);

  const isMailOff = isMailSwitchedOff(ws);
  const isDiscoveringMail = isMailDiscovering(ws, isMailOff);

  const tiles = buildFirstRunTiles({
    sources: ws.sources,
    accounts: ws.accounts,
    permissions: ws.permissions,
    sourceOff: {
      mail: isMailOff,
      notes: ws.sourceConfigs?.notes.isOff === true,
      reminders: ws.sourceConfigs?.reminders.isOff === true,
    },
    activating: {
      notes: activation.isActivating("notes"),
      reminders: activation.isActivating("reminders"),
    },
    isDiscoveringMail,
    notesParts: notes.parts,
    notesError: notes.loadError,
    notesRetrying: notes.isRetrying,
    remindersParts: reminders.parts,
    remindersError: reminders.loadError,
    remindersRetrying: reminders.isRetrying,
    signingIn: readSigningIn(signIns),
  });

  const markRetrying = usePickerRetryFocus(tiles, popover);

  const addWhatsApp = () => {
    popover.closeOpen();
    signIns.whatsapp.signIn();
  };

  const handleToggleTile = (tile: FirstRunTileData, next: boolean) => {
    if (tile.isSignedOut && isChatSource(tile.id)) {
      const { waitingFor, stopWaiting, signIn } = signIns[tile.id];
      if (waitingFor !== null) stopWaiting();
      else if (isNewWhatsApp(tile)) popover.toggleOpen(tile.id);
      else signIn();
      return;
    }
    if (tile.id === "notes" || tile.id === "reminders") activation.cancel(tile.id);
    void setSourceOn(tile.id, next);
  };

  const handleToggleItem = (tile: FirstRunTileData, item: FirstRunSourceItem, next: boolean) => {
    if (tile.id === "notes" || tile.id === "reminders") {
      activation.toggleItem(
        { ...tile, id: tile.id },
        item,
        next,
        tile.id === "notes" ? notes : reminders,
      );
      return;
    }
    void ws.updateAccount({ accountId: item.id, enabled: next });
  };

  const retryTileParts = (id: ConfiguredSourceId) => {
    markRetrying(id);
    if (id === "notes") notes.retry();
    else if (id === "reminders") reminders.retry();
  };

  return (
    <div className="first-run-found">
      <SourcesIntro note={describeAddedApp(signIns, tiles)} />
      <div className="first-run-grid">
        {tiles.map((tile, index) => (
          <FirstRunSourceTile
            key={tile.id}
            tile={tile}
            delaySeconds={0.12 + index * 0.06}
            isOpen={popover.openTile === tile.id}
            mainRef={popover.bindMainRef(tile.id)}
            moreRef={popover.bindMoreRef(tile.id)}
            onOpenApp={findOpenApp(signIns, tile.id)}
            onToggleTile={(next) => handleToggleTile(tile, next)}
            onSetUp={addWhatsApp}
            onToggleItem={(item, next) => handleToggleItem(tile, item, next)}
            onToggleOpen={() => popover.toggleOpen(tile.id)}
            onRetry={tile.loadError !== undefined ? () => retryTileParts(tile.id) : undefined}
          />
        ))}
      </div>
      <div
        className="first-run-foot first-run-enter"
        style={{ "--delay": "0.24s" } as CSSProperties}
      >
        <FirstRunButton isMain isDisabled={isDiscoveringMail} onClick={onContinue}>
          {isDiscoveringMail ? "Finding Mail accounts…" : "Bring it in"}
        </FirstRunButton>
      </div>
    </div>
  );
}
