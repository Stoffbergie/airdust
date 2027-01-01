import { Icon, type IconName } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import type { CallDeviceKind } from "./connection/CallConnection.ts";

const USUAL_ICONS: Record<CallDeviceKind, IconName> = {
  Microphone: "mic",
  Camera: "video",
  Speaker: "sound",
};
/** The first that fits the name of a device says what it is. */
const ICONS_BY_NAME: ReadonlyArray<readonly [RegExp, IconName]> = [
  [/iphone|desk view/i, "smartphone"],
  [/ipad/i, "tablet"],
  [/airpods|beats|buds|head(?:phone|set)|jabra|wh-|wf-/i, "headphones"],
  [/macbook|built-in/i, "laptop"],
  [/display|imac|monitor|hdmi|\btv\b/i, "monitor"],
  [/webcam|logitech|brio|\bcam\b/i, "webcam"],
  [/virtual|blackhole|loopback|aggregate|multi-output/i, "waveform"],
];

/** What a microphone, camera or speaker is, as far as its name tells. */
export function DeviceIcon({
  kind,
  name,
}: {
  readonly kind: CallDeviceKind;
  readonly name: string;
}) {
  if (/microsoft teams/i.test(name)) return <SourceBrandIcon kind="teams" size={16} />;
  const [, icon] = ICONS_BY_NAME.find(([pattern]) => pattern.test(name)) ?? [];
  return <Icon name={icon ?? USUAL_ICONS[kind]} />;
}
