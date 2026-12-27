/** Pointer and keyboard accessible vertical resize handle for a right-docked drawer. */
export function DrawerResizeHandle(props: {
  readonly widthPx: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly onStartResize: (clientX: number) => void;
  readonly onStepResize: (deltaPx: number) => void;
}) {
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize event drawer"
      aria-valuemin={props.minWidth}
      aria-valuemax={props.maxWidth}
      aria-valuenow={props.widthPx}
      onPointerDown={(e) => {
        e.preventDefault();
        props.onStartResize(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          props.onStepResize(24);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          props.onStepResize(-24);
        } else if (e.key === "Home") {
          e.preventDefault();
          props.onStepResize(-props.maxWidth);
        } else if (e.key === "End") {
          e.preventDefault();
          props.onStepResize(props.maxWidth);
        }
      }}
      className="airdust-no-drag group absolute inset-y-0 left-0 z-10 w-2 -translate-x-1/2 cursor-col-resize focus-visible:outline-none"
    >
      <div className="mx-auto h-full w-[2px] bg-transparent transition-colors group-hover:bg-hairline-strong group-focus-visible:bg-accent" />
    </div>
  );
}
