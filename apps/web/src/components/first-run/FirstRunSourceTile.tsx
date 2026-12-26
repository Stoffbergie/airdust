import { Check, ChevronDown } from "lucide-react";
import type { CSSProperties, Ref } from "react";

import type { FirstRunSourceItem, FirstRunTileData } from "../../lib/firstRunSources.ts";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

interface FirstRunSourceTileProps {
  readonly tile: FirstRunTileData;
  readonly delaySeconds: number;
  readonly isOpen: boolean;
  readonly moreRef?: Ref<HTMLButtonElement>;
  readonly onToggleTile: (next: boolean) => void;
  readonly onToggleItem: (item: FirstRunSourceItem, next: boolean) => void;
  readonly onToggleOpen: () => void;
}

function TileCheckCircle() {
  return (
    <span className="first-run-check" aria-hidden="true">
      <Check size={13} strokeWidth={3} />
    </span>
  );
}

/** One selectable app tile on the "Found on your Mac" screen, with optional account picker. */
export function FirstRunSourceTile(props: FirstRunSourceTileProps) {
  const { tile, delaySeconds, isOpen, moreRef } = props;
  const tileClass = `first-run-tile first-run-enter ${isOpen ? "is-open" : ""}`;
  return (
    <div
      className={tileClass}
      style={{ "--delay": `${String(delaySeconds)}s` } as CSSProperties}
      data-source-tile={tile.id}
    >
      <label className="first-run-pickall airdust-no-drag">
        <input
          type="checkbox"
          checked={tile.isOn}
          onChange={(event) => props.onToggleTile(event.target.checked)}
        />
        <span className="first-run-tile-icon">
          <SourceBrandIcon kind={tile.id} size={60} />
        </span>
        <span>
          <b>{tile.title}</b>
        </span>
        <TileCheckCircle />
      </label>

      {tile.countLabel !== undefined ? (
        <>
          <button
            ref={moreRef}
            type="button"
            className="first-run-sub-label is-more airdust-no-drag"
            aria-expanded={isOpen}
            aria-label={`${tile.title}, ${tile.countLabel}`}
            onClick={props.onToggleOpen}
          >
            <span>{tile.countLabel}</span>
            <ChevronDown size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>
          <div className="first-run-pop airdust-no-drag">
            {tile.items.map((item) => (
              <label key={item.id}>
                <input
                  type="checkbox"
                  checked={item.isOn}
                  onChange={(event) => props.onToggleItem(item, event.target.checked)}
                />
                <span>
                  <b>{item.name}</b>
                  {item.note !== undefined && <small>{item.note}</small>}
                </span>
                <TileCheckCircle />
              </label>
            ))}
          </div>
        </>
      ) : (
        <span className="first-run-sub-label">{tile.staticLabel}</span>
      )}
    </div>
  );
}
