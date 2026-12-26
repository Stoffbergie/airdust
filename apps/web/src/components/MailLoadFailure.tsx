/** Says that a mail did not open, with a way to try again. */
export function MailLoadFailure({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <p className="mt-0.5 text-[15px] leading-6 text-ink-muted">
      This message could not be opened.{" "}
      <button
        type="button"
        onClick={onRetry}
        className="cursor-pointer font-semibold text-ink hover:underline"
      >
        Try again
      </button>
    </p>
  );
}
