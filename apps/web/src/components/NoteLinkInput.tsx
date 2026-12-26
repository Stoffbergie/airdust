import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { completeLink } from "../lib/notes/noteLook.ts";

interface NoteLinkInputProps {
  readonly address: string;
  readonly onLink: (address: string) => void;
  readonly onLeave: () => void;
}

/** Asks where the selected words should lead. Left empty, it takes their link away. */
export function NoteLinkInput({ address, onLink, onLeave }: NoteLinkInputProps) {
  const [typed, setTyped] = useState(address);
  const [isInvalid, setIsInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.select(), []);
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return onLeave();
    const trimmed = typed.trim();
    if (trimmed !== "" && completeLink(trimmed) === undefined) {
      setIsInvalid(true);
      return;
    }
    onLink(typed);
  };
  return (
    <input
      ref={inputRef}
      value={typed}
      aria-label="Link"
      aria-invalid={isInvalid}
      placeholder="Paste a link"
      spellCheck={false}
      onChange={(event) => {
        setTyped(event.target.value);
        if (isInvalid) setIsInvalid(false);
      }}
      onKeyDown={press}
      className={`h-[30px] w-[250px] bg-transparent px-2.5 text-[14px] outline-none placeholder:text-ink-muted ${
        isInvalid ? "text-danger" : "text-ink"
      }`}
    />
  );
}
