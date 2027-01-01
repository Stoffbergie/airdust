/** One quiet line in the middle of a file that is shown in a large window. */
export function PreviewNote({ state }: { readonly state: "opening" | "failed" }) {
  return (
    <p role="status" className="m-auto text-[14px] text-ink-muted">
      {state === "opening" ? "Opening…" : "This file can’t be shown here."}
    </p>
  );
}
