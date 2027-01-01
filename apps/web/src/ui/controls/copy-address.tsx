import { useCopied } from "../behaviour/useCopied.ts";

/** The mail address of someone. Pressing it copies it. */
export function CopyAddress({ email }: { readonly email: string }) {
  const { copy, resultLabel } = useCopied(email);
  return (
    <button
      type="button"
      title="Copy"
      onClick={() => void copy()}
      className="w-full cursor-pointer truncate text-left text-[13px] leading-[18px] text-ink-muted underline-offset-2 hover:text-ink hover:underline"
    >
      <span aria-live="polite">{resultLabel ?? email}</span>
    </button>
  );
}
