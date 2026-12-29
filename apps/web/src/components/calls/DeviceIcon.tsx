import {
  AudioLines,
  Headphones,
  Laptop,
  type LucideIcon,
  Mic,
  Monitor,
  Smartphone,
  Tablet,
  Video,
  Volume2,
  Webcam,
} from "lucide-react";

import type { CallDeviceKind } from "../../lib/calls/CallConnection.ts";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

const SIZE = 16;
const USUAL_ICONS: Record<CallDeviceKind, LucideIcon> = {
  Microphone: Mic,
  Camera: Video,
  Speaker: Volume2,
};
/** The first that fits the name of a device says what it is. */
const ICONS_BY_NAME: ReadonlyArray<readonly [RegExp, LucideIcon]> = [
  [/iphone|desk view/i, Smartphone],
  [/ipad/i, Tablet],
  [/airpods|beats|buds|head(?:phone|set)|jabra|wh-|wf-/i, Headphones],
  [/macbook|built-in/i, Laptop],
  [/display|imac|monitor|hdmi|\btv\b/i, Monitor],
  [/webcam|logitech|brio|\bcam\b/i, Webcam],
  [/virtual|blackhole|loopback|aggregate|multi-output/i, AudioLines],
];

/** What a microphone, camera or speaker is, as far as its name tells. */
export function DeviceIcon({
  kind,
  name,
}: {
  readonly kind: CallDeviceKind;
  readonly name: string;
}) {
  if (/microsoft teams/i.test(name)) return <SourceBrandIcon kind="teams" size={SIZE} />;
  const [, Icon] = ICONS_BY_NAME.find(([pattern]) => pattern.test(name)) ?? [];
  const Shown = Icon ?? USUAL_ICONS[kind];
  return <Shown size={SIZE} strokeWidth={1.7} aria-hidden="true" />;
}
