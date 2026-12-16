import { toast } from "@ui-sdk/react/toast";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

interface DraftRefPillProps {
  readonly value: string;
  readonly onCopied?: (value: string) => void;
}

export function DraftRefPill({ value, onCopied }: DraftRefPillProps) {
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const isCopied = copiedValue === value;

  useEffect(() => {
    if (copiedValue === null) {
      return;
    }
    const timer = window.setTimeout(() => setCopiedValue(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedValue]);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard === undefined) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      onCopied?.(value);
    } catch {
      toast("Unable to access clipboard");
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={`airdust-press inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] font-medium transition-colors ${
        isCopied
          ? "border-ok/30 bg-ok-soft text-ok"
          : "border-hairline bg-surface-subtle font-mono text-ink-secondary hover:bg-surface-selected hover:text-ink"
      }`}
    >
      {isCopied ? (
        <>
          <Check size={12} strokeWidth={2.4} aria-hidden="true" />
          <span className="font-sans font-semibold">Copied ref</span>
        </>
      ) : (
        <>
          <Copy size={12} strokeWidth={1.8} aria-hidden="true" />
          <span>{value}</span>
        </>
      )}
    </button>
  );
}
