import type { CSSProperties, Ref } from "react";

import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { FailureText } from "../../window/FailureText.tsx";
import { WhatsAppSetupLink } from "../accounts/connect/WhatsAppSetupLink.tsx";
import { isNewWhatsApp } from "./firstRunPopover.ts";
import type { FirstRunSourceItem, FirstRunTileData } from "./firstRunSources.ts";
import { FirstRunWhatsAppSetup } from "./FirstRunWhatsAppSetup.tsx";

interface FirstRunSourceTileProps {
  readonly tile: FirstRunTileData;
  readonly delaySeconds: number;
  readonly isOpen: boolean;
  readonly mainRef?: Ref<HTMLElement>;
  readonly moreRef?: Ref<HTMLButtonElement>;
  /** Set while the person has to sign in to the app first. */
  readonly onOpenApp?: (() => void) | undefined;
  readonly onToggleTile: (next: boolean) => void;
  /** Called once WhatsApp has all it needs. */
  readonly onSetUp: () => void;
  readonly onToggleItem: (item: FirstRunSourceItem, next: boolean) => void;
  readonly onToggleOpen: () => void;
  readonly onRetry?: (() => void) | undefined;
}

function TileCheckCircle() {
  return (
    <span className="first-run-check" aria-hidden="true">
      <Icon name="check" size="small" />
    </span>
  );
}

function TileBody({ tile }: { readonly tile: FirstRunTileData }) {
  return (
    <>
      <span className="first-run-tile-icon">
        <SourceBrandIcon kind={tile.id} size={60} />
      </span>
      <span>
        <b>{tile.title}</b>
      </span>
      <TileCheckCircle />
    </>
  );
}

/** What the app brings, or what is left to set up once WhatsApp was added. */
function TileNote({
  tile,
  onOpenApp,
  onCancel,
}: {
  readonly tile: FirstRunTileData;
  readonly onOpenApp: (() => void) | undefined;
  readonly onCancel: () => void;
}) {
  if (onOpenApp !== undefined) {
    return (
      <div className="first-run-sub-actions airdust-no-drag">
        <button type="button" className="first-run-sub-label is-more" onClick={onOpenApp}>
          {`Open ${tile.title}`}
        </button>
        <button type="button" className="first-run-sub-label is-more" onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }
  const note = <span className="first-run-sub-label">{tile.staticLabel}</span>;
  const isWhatsAppAdded = tile.id === "whatsapp" && !tile.isSignedOut && tile.isOn;
  if (!isWhatsAppAdded || tile.isBlocked === true) return note;
  return (
    <WhatsAppSetupLink className="first-run-sub-label is-more airdust-no-drag" otherwise={note} />
  );
}

function describeAdding({ id, title }: FirstRunTileData, isWaiting: boolean): string {
  if (isWaiting) return `Cancel adding ${title}`;
  return id === "whatsapp" ? "Add WhatsApp" : `Sign in to add ${title}`;
}

/** One selectable app tile on the "Found on your Mac" screen, with optional account picker. */
export function FirstRunSourceTile(props: FirstRunSourceTileProps) {
  const { tile, delaySeconds, isOpen, mainRef, moreRef } = props;
  const tileClass = `first-run-tile first-run-enter ${isOpen ? "is-open" : ""}`;
  return (
    <div
      className={tileClass}
      style={{ "--delay": `${String(delaySeconds)}s` } as CSSProperties}
      data-source-tile={tile.id}
    >
      {tile.isSignedOut ? (
        <button
          ref={mainRef as Ref<HTMLButtonElement>}
          type="button"
          className="first-run-pickall airdust-no-drag"
          aria-expanded={isNewWhatsApp(tile) ? isOpen : undefined}
          aria-label={describeAdding(tile, props.onOpenApp !== undefined)}
          onClick={() => props.onToggleTile(true)}
        >
          <TileBody tile={tile} />
        </button>
      ) : (
        <label className="first-run-pickall airdust-no-drag">
          <input
            ref={mainRef as Ref<HTMLInputElement>}
            type="checkbox"
            checked={tile.isOn}
            onChange={(event) => props.onToggleTile(event.target.checked)}
          />
          <TileBody tile={tile} />
        </label>
      )}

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
            <Icon name="chevron-down" />
          </button>
          <div className="first-run-pop airdust-no-drag">
            {tile.loadError !== undefined && tile.items.length === 0 ? (
              <div className="first-run-pop-error">
                <p>
                  <FailureText notice={tile.loadError} />
                </p>
                {props.onRetry !== undefined && (
                  <button
                    type="button"
                    className="first-run-pop-retry"
                    disabled={tile.isRetrying === true}
                    onClick={props.onRetry}
                  >
                    {tile.isRetrying === true ? "Retrying…" : "Try again"}
                  </button>
                )}
              </div>
            ) : (
              tile.items.map((item) => (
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
              ))
            )}
          </div>
        </>
      ) : (
        <TileNote
          tile={tile}
          onOpenApp={props.onOpenApp}
          onCancel={() => props.onToggleTile(true)}
        />
      )}
      {isOpen && isNewWhatsApp(tile) && <FirstRunWhatsAppSetup onDone={props.onSetUp} />}
    </div>
  );
}
