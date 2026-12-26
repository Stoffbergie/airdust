import { toast } from "@ui-sdk/react/toast";
import { Copy } from "lucide-react";

import { colorCode } from "../lib/codeColors.ts";

const COLORS = { word: "text-[var(--code-word)]", text: "text-[var(--code-text)]" };

/** Code in a message, with its words coloured and a button that copies it. */
export function CodeBlock({ code }: { readonly code: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast("Copied");
    } catch {
      toast("Could not copy code");
    }
  };
  return (
    <div className="relative w-[min(560px,100%)] rounded-[12px] bg-ink/4">
      <pre className="overflow-x-auto py-[13px] pr-11 pl-4 font-mono text-[13px] leading-5 [overflow-wrap:normal]">
        {colorCode(code).map((part) => {
          if (part.kind === undefined) return part.text;
          return (
            <span key={part.start} className={COLORS[part.kind]}>
              {part.text}
            </span>
          );
        })}
      </pre>
      <button
        type="button"
        aria-label="Copy code"
        title="Copy"
        onClick={() => void copy()}
        className="absolute top-2 right-2 inline-flex h-[25px] w-[25px] cursor-pointer items-center justify-center rounded-[7px] text-ink-muted hover:bg-ink/7 hover:text-ink"
      >
        <Copy size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}
