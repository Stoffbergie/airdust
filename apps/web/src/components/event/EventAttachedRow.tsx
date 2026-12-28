// @effect-diagnostics globalTimers:off
import { FileText, Paperclip, Plus } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarAttachedItem, GlobalSearchResponse } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import { listAttachables, toItemKey } from "../../lib/event/attachables.ts";
import { Chip } from "../ui/chip.tsx";
import { FieldInput, FieldRow } from "../ui/field-row.tsx";
import { FileName } from "../ui/file-name.tsx";
import { HoverGlide } from "../ui/hover-glide.tsx";
import { PickRow } from "../ui/pick-row.tsx";
import { PopPanel } from "../ui/pop-panel.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };
const SEARCH_DELAY_MS = 60;
const MAX_ATTACHED = 20;

const BRANDS = { mail: "mail", note: "notes", reminder: "reminders", channel: undefined } as const;

const readChatBrand = (source: CalendarAttachedItem["source"]) =>
  isChatSource(source) ? source : "other";

function ItemIcon({ item }: { readonly item: CalendarAttachedItem }) {
  if (item.kind === "attachment")
    return <FileText size={17} strokeWidth={1.7} aria-hidden="true" />;
  return <SourceBrandIcon kind={BRANDS[item.kind] ?? readChatBrand(item.source)} size={18} />;
}

/** Searches while typing. Before that it looks for what goes with the title of the event. */
function useAttachables(query: string, kept: ReadonlyArray<CalendarAttachedItem>) {
  const [found, setFound] = useState<{
    readonly query: string;
    readonly response: GlobalSearchResponse | null;
  }>();
  useEffect(() => {
    if (query === "") return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      void callDaemonRpc<GlobalSearchResponse>("search.query", { query })
        .then((response) => {
          if (isCurrent) setFound({ query, response });
        })
        .catch(() => {
          if (isCurrent) setFound({ query, response: null });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [query]);
  const isReady = query !== "" && found?.query === query;
  const items = isReady && found.response !== null ? listAttachables(found.response, kept) : [];
  return { items, isReady };
}

function AttachPicker(props: {
  readonly topic: string;
  readonly kept: ReadonlyArray<CalendarAttachedItem>;
  readonly onPick: (item: CalendarAttachedItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const { items, isReady } = useAttachables(query.trim() || props.topic, props.kept);
  const active = Math.min(activeIndex, items.length - 1);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = ARROW_STEPS[event.key];
    if (step === undefined && event.key !== "Enter") return;
    event.preventDefault();
    const item = items[active];
    if (step !== undefined) setActiveIndex((active + step + items.length) % (items.length || 1));
    else if (item !== undefined) props.onPick(item);
  };
  return (
    <>
      <FieldInput
        fill="soft"
        type="text"
        autoComplete="off"
        aria-label="Find a mail, note or file"
        placeholder="Find a mail, note or file"
        className="w-full"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={onKeyDown}
      />
      {items.length > 0 && (
        <div className="relative isolate mt-1">
          <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
          <HoverGlide rows="button:not([data-active])" className="rounded-[9px] bg-soft" />
          {items.map((item, index) => (
            <PickRow
              key={toItemKey(item)}
              label={item.title}
              note={item.author}
              picture={<ItemIcon item={item} />}
              isActive={index === active}
              onPick={() => props.onPick(item)}
            />
          ))}
        </div>
      )}
      {isReady && items.length === 0 && query.trim() !== "" && (
        <p className="px-[11px] py-2.5 text-[13.5px] text-ink-muted">Nothing found</p>
      )}
    </>
  );
}

/** Mails, chats, notes and files that go with the event. */
export function EventAttachedRow(props: {
  readonly items: ReadonlyArray<CalendarAttachedItem>;
  /** What to look for before something is typed: the name of the event. */
  readonly topic: string;
  readonly disabled?: boolean | undefined;
  readonly onOpen?: ((item: CalendarAttachedItem) => void) | undefined;
  readonly onChange: (items: ReadonlyArray<CalendarAttachedItem>) => void;
}) {
  const { items, disabled = false, onChange, onOpen } = props;
  const [isOpen, setIsOpen] = useState(false);
  const hasItems = items.length > 0;
  const canAdd = !disabled && items.length < MAX_ATTACHED;
  return (
    <FieldRow icon={<Paperclip size={18} strokeWidth={1.6} />}>
      {items.map((item) => (
        <Chip
          key={toItemKey(item)}
          shape="thing"
          picture={<ItemIcon item={item} />}
          title={item.title}
          removeLabel={`Remove ${item.title}`}
          onOpen={onOpen && (() => onOpen(item))}
          onRemove={disabled ? undefined : () => onChange(items.filter((other) => other !== item))}
        >
          <span className="max-w-[150px]">
            {item.kind === "attachment" ? (
              <FileName name={item.title} />
            ) : (
              <span className="block truncate">{item.title}</span>
            )}
          </span>
        </Chip>
      ))}
      {canAdd && (
        <PopPanel
          label="Add a mail, note or file"
          side="top"
          className="w-[372px] p-1.5"
          isOpen={isOpen}
          onOpenChange={setIsOpen}
          trigger={
            <button
              type="button"
              aria-label="Add a mail, note or file"
              className={`inline-flex h-[34px] cursor-pointer items-center justify-center rounded-[10px] px-1 text-[14px] text-ink-muted hover:text-ink aria-expanded:text-ink ${
                hasItems ? "min-w-[34px] hover:bg-soft" : ""
              }`}
            >
              {hasItems ? <Plus size={17} aria-hidden="true" /> : "Add a mail, note or file"}
            </button>
          }
        >
          <AttachPicker
            topic={props.topic}
            kept={items}
            onPick={(item) => {
              onChange([...items, item]);
              setIsOpen(false);
            }}
          />
        </PopPanel>
      )}
    </FieldRow>
  );
}
