import { useCopied } from "../../../ui/behaviour/useCopied.ts";
import { Icon } from "../../../ui/icons/icon.tsx";
import { colorCode, nameCodeLanguage } from "./codeColors.ts";

const COLORS = { word: "text-[var(--code-word)]", text: "text-[var(--code-text)]" };

const FAILED_LABEL =
  "absolute top-2 right-[37px] rounded-[7px] bg-[var(--sheet-canvas)] px-2 text-[12px] leading-[25px] text-ink-muted";
const RESULT_ICONS = { copied: "check", failed: "x" } as const;

/** Code in a message, with its words coloured and a button that copies it. */
export function CodeBlock(props: {
  readonly code: string;
  readonly language?: string | undefined;
}) {
  const { code, language } = props;
  const languageName = nameCodeLanguage(language);
  const { copy, result, resultLabel } = useCopied(code);
  const sign = result === undefined ? "copy" : RESULT_ICONS[result];
  return (
    <div className="relative w-[min(560px,100%)] rounded-[12px] bg-ink/4">
      {languageName !== undefined && (
        <p className="pt-2 pr-11 pl-4 text-[12px] leading-[25px] text-ink-muted">{languageName}</p>
      )}
      <pre
        className={`overflow-x-auto pb-[13px] pl-4 font-mono text-[13px] leading-5 [overflow-wrap:normal] ${languageName === undefined ? "pt-[13px] pr-11 [mask:linear-gradient(#000_0_0)_right_top/44px_33px_no-repeat_exclude,linear-gradient(#000_0_0)]" : "pt-0.5 pr-4"}`}
      >
        {colorCode(code, language).map((part) => {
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
        title={resultLabel ?? "Copy"}
        onClick={() => void copy()}
        className="absolute top-2 right-2 inline-flex h-[25px] w-[25px] cursor-pointer items-center justify-center rounded-[7px] text-ink-muted hover:bg-ink/7 hover:text-ink"
      >
        <Icon name={sign} size="small" />
      </button>
      <span role="status" className={result === "failed" ? FAILED_LABEL : "sr-only"}>
        {resultLabel}
      </span>
    </div>
  );
}
