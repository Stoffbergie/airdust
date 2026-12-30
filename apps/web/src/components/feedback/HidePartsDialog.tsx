import { type PointerEvent, useRef, useState } from "react";

import type { DraftPicture } from "../../lib/feedback/feedbackState.ts";
import { hideAreas, type PictureArea } from "../../lib/feedback/pictureCanvas.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { OverlayShell } from "../ui/overlay-shell.tsx";

/** Less than this is a click and not a drag. */
const SMALLEST_AREA = 6;
const THINNEST_SIDE = 2;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where the pointer is in the picture, in its own pixels. */
function readPoint(event: PointerEvent<HTMLElement>): Point {
  const frame = event.currentTarget.getBoundingClientRect();
  const picture = event.currentTarget.querySelector("img");
  const width = picture?.naturalWidth ?? frame.width;
  const height = picture?.naturalHeight ?? frame.height;
  const x = ((event.clientX - frame.left) / frame.width) * width;
  const y = ((event.clientY - frame.top) / frame.height) * height;
  return { x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) };
}

function spanArea(from: Point, to: Point): PictureArea {
  return {
    x: Math.floor(Math.min(from.x, to.x)),
    y: Math.floor(Math.min(from.y, to.y)),
    width: Math.max(THINNEST_SIDE, Math.ceil(Math.abs(to.x - from.x))),
    height: Math.max(THINNEST_SIDE, Math.ceil(Math.abs(to.y - from.y))),
  };
}

function HiddenAreas(props: {
  readonly areas: ReadonlyArray<PictureArea>;
  readonly size: { readonly width: number; readonly height: number };
}) {
  const { width, height } = props.size;
  return props.areas.map((area) => (
    <span
      key={`${String(area.x)} ${String(area.y)} ${String(area.width)}`}
      className="pointer-events-none absolute rounded-[4px] bg-black"
      style={{
        left: `${String((area.x / width) * 100)}%`,
        top: `${String((area.y / height) * 100)}%`,
        width: `${String((area.width / width) * 100)}%`,
        height: `${String((area.height / height) * 100)}%`,
      }}
    />
  ));
}

/** A picture on which someone drags over what should not be seen. */
export function HidePartsDialog(props: {
  readonly picture: DraftPicture;
  /** Gets the picture with the parts gone, or nothing when it stays as it is. */
  readonly onDone: (dataUrl: string | undefined) => void;
}) {
  const [areas, setAreas] = useState<ReadonlyArray<PictureArea>>([]);
  const startRef = useRef<Point | null>(null);
  const [drawn, setDrawn] = useState<PictureArea | null>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [hasFailed, setHasFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const shown = drawn === null ? areas : [...areas, drawn];

  const finishArea = () => {
    if (drawn !== null && Math.max(drawn.width, drawn.height) >= SMALLEST_AREA) {
      setAreas([...areas, drawn]);
    }
    startRef.current = null;
    setDrawn(null);
  };
  const finish = () => {
    if (areas.length === 0) {
      props.onDone(undefined);
      return;
    }
    setIsSaving(true);
    hideAreas(props.picture.dataUrl, areas).then(props.onDone, () => {
      setHasFailed(true);
      setIsSaving(false);
    });
  };

  return (
    <OverlayShell
      title="Hide what we should not see"
      widthClass="w-[1012px]"
      onClose={() => {
        if (!isSaving) props.onDone(undefined);
      }}
    >
      <div data-feedback className="flex min-h-0 flex-col p-[18px]">
        <header className="mb-3.5 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[17px] leading-6 font-[650] tracking-[-0.015em]">
              Hide what we should not see
            </h2>
            <p role="status" className="text-[13.5px] text-ink-muted">
              {hasFailed
                ? "That did not work. Take the picture out instead."
                : "Drag over it. It is gone from the picture before it leaves your Mac."}
            </p>
          </div>
          <div className="flex gap-1.5">
            <ActionButton
              tone="ghost"
              disabled={areas.length === 0 || isSaving}
              onClick={() => setAreas(areas.slice(0, -1))}
            >
              Undo
            </ActionButton>
            <ActionButton disabled={isSaving} onClick={finish}>
              Done
            </ActionButton>
          </div>
        </header>
        <div className="flex min-h-0 justify-center">
          <div
            onPointerDown={(event) => {
              event.preventDefault();
              if (isSaving) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              startRef.current = readPoint(event);
            }}
            onPointerMove={(event) => {
              if (startRef.current !== null) {
                setDrawn(spanArea(startRef.current, readPoint(event)));
              }
            }}
            onPointerUp={finishArea}
            onPointerCancel={finishArea}
            className="relative cursor-crosshair touch-none overflow-hidden rounded-[10px]"
          >
            <img
              src={props.picture.dataUrl}
              alt="What goes with your report"
              draggable={false}
              onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
                setSize({ width, height })
              }
              className="block max-h-[calc(100vh-var(--notices-height,0px)-170px)] max-w-full"
            />
            <HiddenAreas areas={shown} size={size} />
          </div>
        </div>
      </div>
    </OverlayShell>
  );
}
