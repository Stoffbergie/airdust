import { DoorClosed, Link, MapPin } from "lucide-react";

/** What each kind of place looks like. */
export const PLACE_ICONS = {
  place: <MapPin size={17} strokeWidth={1.7} aria-hidden="true" />,
  room: <DoorClosed size={17} strokeWidth={1.7} aria-hidden="true" />,
  link: <Link size={17} strokeWidth={1.8} aria-hidden="true" />,
};
