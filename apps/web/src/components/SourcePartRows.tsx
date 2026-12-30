import { Hash } from "lucide-react";
import { memo, type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { ChatSourceId, SourcePartView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import { useSourceParts } from "../lib/sourceSettings.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const NOTHING_FOUND = {
  teams: undefined,
  slack: undefined,
  whatsapp: undefined,
  notes: "No notes found",
  reminders: "No lists found",
};

const ROW_HEIGHT = 49;
const ROWS_PER_STRETCH = 40;
/** How far below the screen rows are already made, in pixels. */
const REACH = 800;

type SetPartOn = (partId: string, enabled: boolean) => void;

const PartRow = memo(function PartRow(props: {
  readonly part: SourcePartView;
  readonly isChat: boolean;
  readonly setPartOn: SetPartOn;
}) {
  const { part, isChat } = props;
  return (
    <SettingRow
      name={part.name}
      note={part.note}
      icon={isChat ? <Hash size={16} strokeWidth={1.7} aria-hidden="true" /> : undefined}
    >
      <ToggleSwitch
        checked={part.isOn}
        onChange={(next) => props.setPartOn(part.id, next)}
        label={part.note === undefined ? part.name : `${part.name}, ${part.note}`}
      />
    </SettingRow>
  );
});

/** Some rows in a row, made once they come near the screen, because a tenant can have a thousand. */
function RowStretch(props: {
  readonly parts: ReadonlyArray<SourcePartView>;
  readonly isChat: boolean;
  readonly isMadeAtOnce: boolean;
  readonly onFocusInside: () => void;
  readonly setPartOn: SetPartOn;
  readonly elementRef?: RefObject<HTMLDivElement | null> | undefined;
}) {
  const { parts, isChat, isMadeAtOnce, onFocusInside, setPartOn, elementRef } = props;
  const placeRef = useRef<HTMLDivElement>(null);
  const [isObserved, setIsObserved] = useState(false);
  const isMade = isMadeAtOnce || isObserved;
  useEffect(() => {
    if (isMade || placeRef.current === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setIsObserved(true);
      },
      { root: placeRef.current.closest("section[aria-label]"), rootMargin: `${REACH}px 0px` },
    );
    observer.observe(placeRef.current);
    return () => observer.disconnect();
  }, [isMade]);
  return (
    <div
      ref={(node) => {
        placeRef.current = node;
        if (elementRef !== undefined) elementRef.current = node;
      }}
      onFocus={onFocusInside}
      className="border-b border-hairline last:border-b-0"
      style={isMade ? undefined : { height: parts.length * ROW_HEIGHT }}
    >
      {isMade &&
        parts.map((part) => (
          <PartRow key={part.id} part={part} isChat={isChat} setPartOn={setPartOn} />
        ))}
    </div>
  );
}

/** A switch for each channel, folder or list of a source. */
export function SourcePartRows(props: {
  readonly source: ChatSourceId | "notes" | "reminders";
  readonly revision: number;
  readonly canRead?: boolean | undefined;
}) {
  const { source } = props;
  const { parts, loadError, isRetrying, retry, setPartOn } = useSourceParts(source, props.revision);
  const [revealedUpTo, setRevealedUpTo] = useState(0);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const firstStretchRef = useRef<HTMLDivElement>(null);
  const restoreAfterRetryRef = useRef(false);
  useEffect(() => {
    if (!restoreAfterRetryRef.current || parts === undefined) return;
    restoreAfterRetryRef.current = false;
    if (document.activeElement === document.body) {
      firstStretchRef.current?.querySelector<HTMLElement>("button, [role='switch']")?.focus();
    }
  }, [parts]);
  const stretches = useMemo(() => {
    const count = Math.ceil((parts?.length ?? 0) / ROWS_PER_STRETCH);
    return Array.from({ length: count }, (_, chunk) => ({
      id: `${source}-${String(chunk)}`,
      chunk,
      items: parts?.slice(chunk * ROWS_PER_STRETCH, (chunk + 1) * ROWS_PER_STRETCH) ?? [],
    }));
  }, [parts, source]);
  if (parts === undefined && loadError !== undefined) {
    return (
      <SettingRow name="Could not load this list" note={loadError.text}>
        {loadError.report !== undefined && (
          <ActionButton tone="ghost" data-notice-action onClick={loadError.report}>
            Report
          </ActionButton>
        )}
        <ActionButton
          ref={retryButtonRef}
          tone="soft"
          aria-busy={isRetrying}
          onClick={() => {
            if (isRetrying) return;
            restoreAfterRetryRef.current = document.activeElement === retryButtonRef.current;
            retry();
          }}
        >
          {isRetrying ? "Trying…" : "Try again"}
        </ActionButton>
      </SettingRow>
    );
  }
  const nothingFound = NOTHING_FOUND[source];
  if (parts?.length === 0 && nothingFound !== undefined && props.canRead !== false) {
    return <SettingRow name={nothingFound} />;
  }
  return stretches.map((stretch) => (
    <RowStretch
      key={stretch.id}
      parts={stretch.items}
      isChat={isChatSource(source)}
      isMadeAtOnce={stretch.chunk <= revealedUpTo}
      onFocusInside={() => setRevealedUpTo((current) => Math.max(current, stretch.chunk + 1))}
      setPartOn={setPartOn}
      elementRef={stretch.chunk === 0 ? firstStretchRef : undefined}
    />
  ));
}
