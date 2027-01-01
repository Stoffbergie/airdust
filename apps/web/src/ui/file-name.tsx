/** A file name on one line. One that does not fit is cut before its ending, but copied whole. */
export function FileName({
  name,
  className = "max-w-full font-medium",
}: {
  readonly name: string;
  readonly className?: string;
}) {
  return (
    <span
      dir="auto"
      title={name}
      className={`airdust-file-name flex w-fit min-w-0 overflow-hidden ${className}`}
    >
      <span className="truncate pr-px">{name}</span>
      <span aria-hidden="true" className="airdust-file-name-ending shrink-0 select-none">
        {name.match(/.{0,10}$/su)}
      </span>
    </span>
  );
}
