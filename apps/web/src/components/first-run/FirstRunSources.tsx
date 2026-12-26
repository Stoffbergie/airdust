import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import {
  buildFirstRunTiles,
  type FirstRunSourceItem,
  type FirstRunTileData,
} from "../../lib/firstRunSources.ts";
import { setSourceOn, useSourceParts } from "../../lib/sourceSettings.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../../lib/useChatSignIn.ts";
import type { ConfiguredSourceId } from "../../lib/workspaceTypes.ts";
import { FirstRunSourceTile } from "./FirstRunSourceTile.tsx";
import { SkyButton } from "./SkyButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunSourcesProps {
  readonly ws: Workspace;
  readonly onContinue: () => void;
}

function useOpenSourcePopover() {
  const [openTile, setOpenTile] = useState<ConfiguredSourceId | null>(null);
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
      moreRefs.current[closed]?.focus();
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
    toggleOpen: (id: ConfiguredSourceId) => setOpenTile((current) => (current === id ? null : id)),
    bindMoreRef: (id: ConfiguredSourceId) => (node: HTMLButtonElement | null) => {
      moreRefs.current[id] = node;
    },
  };
}

/** Shows the six apps found on this Mac so the person can exclude apps or pick individual accounts. */
export function FirstRunSources({ ws, onContinue }: FirstRunSourcesProps) {
  const popover = useOpenSourcePopover();
  const notes = useSourceParts("notes", ws.revision);
  const reminders = useSourceParts("reminders", ws.revision);
  const teamsSignIn = useChatSignIn(ws, "teams");
  const slackSignIn = useChatSignIn(ws, "slack");

  const tiles = buildFirstRunTiles({
    sources: ws.sources,
    accounts: ws.accounts,
    permissions: ws.permissions,
    notesParts: notes.parts,
    remindersParts: reminders.parts,
    signingInTeams: teamsSignIn.isSigningIn,
    signingInSlack: slackSignIn.isSigningIn,
  });

  const handleToggleTile = (tile: FirstRunTileData, next: boolean) => {
    if (tile.isSignedOut && (tile.id === "teams" || tile.id === "slack")) {
      if (tile.id === "teams") teamsSignIn.signIn();
      else slackSignIn.signIn();
      return;
    }
    if (tile.id === "notes" || tile.id === "reminders") {
      const setPartOn = tile.id === "notes" ? notes.setPartOn : reminders.setPartOn;
      for (const item of tile.items) {
        if (item.isOn !== next) setPartOn(item.id, next);
      }
    }
    void setSourceOn(tile.id, next);
  };

  const handleToggleItem = (tile: FirstRunTileData, item: FirstRunSourceItem, next: boolean) => {
    if (tile.id === "notes" || tile.id === "reminders") {
      const setPartOn = tile.id === "notes" ? notes.setPartOn : reminders.setPartOn;
      setPartOn(item.id, next);
      const nextActiveCount = tile.items.filter((entry) =>
        entry.id === item.id ? next : entry.isOn,
      ).length;
      if (next && !tile.isOn) void setSourceOn(tile.id, true);
      else if (!next && nextActiveCount === 0) void setSourceOn(tile.id, false);
      return;
    }
    void ws.updateAccount({ accountId: item.id, enabled: next });
  };

  return (
    <div className="first-run-found">
      <header className="first-run-top">
        <DialogTitle className="first-run-title first-run-enter">Found on your Mac.</DialogTitle>
        <p
          className="first-run-subtitle first-run-enter"
          style={{ "--delay": "0.08s" } as CSSProperties}
        >
          Click anything you’d rather leave out, or open it to choose accounts.
        </p>
      </header>
      <div className="first-run-grid">
        {tiles.map((tile, index) => (
          <FirstRunSourceTile
            key={tile.id}
            tile={tile}
            delaySeconds={0.12 + index * 0.06}
            isOpen={popover.openTile === tile.id}
            moreRef={popover.bindMoreRef(tile.id)}
            onToggleTile={(next) => handleToggleTile(tile, next)}
            onToggleItem={(item, next) => handleToggleItem(tile, item, next)}
            onToggleOpen={() => popover.toggleOpen(tile.id)}
          />
        ))}
      </div>
      <div
        className="first-run-foot first-run-enter"
        style={{ "--delay": "0.24s" } as CSSProperties}
      >
        <SkyButton isMain onClick={onContinue}>
          Bring it in
        </SkyButton>
      </div>
    </div>
  );
}
