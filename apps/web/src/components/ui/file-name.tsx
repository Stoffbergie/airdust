const ENDING_RE = /.{10}$/su;

/** A file name on one line. A long one is cut before its ending, which says what kind of file it is. */
export function FileName({
  name,
  className = "max-w-full font-medium",
}: {
  readonly name: string;
  readonly className?: string;
}) {
  const start = name.replace(ENDING_RE, "");
  return (
    <span
      dir="auto"
      title={name}
      className={`relative inline-flex min-w-0 align-bottom ${className}`}
    >
      <span className="sr-only">{name}</span>
      <span aria-hidden="true" className="overflow-hidden text-ellipsis whitespace-pre">
        {start}
      </span>
      <span aria-hidden="true" className="shrink-0 whitespace-pre">
        {name.slice(start.length)}
      </span>
    </span>
  );
}
