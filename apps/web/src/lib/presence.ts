import type { Availability, SettableAvailability } from "@teamdust/contracts";

export const SETTABLE_AVAILABILITY: ReadonlyArray<{
  readonly value: SettableAvailability;
  readonly label: string;
}> = [
  { value: "Available", label: "Available" },
  { value: "Busy", label: "Busy" },
  { value: "DoNotDisturb", label: "Do not disturb" },
  { value: "BeRightBack", label: "Be right back" },
  { value: "Away", label: "Away" },
  { value: "Offline", label: "Appear offline" },
];

/** Background class for a presence dot, or null when presence is unknown and no dot is drawn. */
export function presenceDotClass(availability: Availability): string | null {
  if (availability === "Available") return "bg-presence-available";
  if (availability === "Busy" || availability === "DoNotDisturb") return "bg-presence-busy";
  if (availability === "Away" || availability === "BeRightBack") return "bg-presence-away";
  return null;
}

/** Presence in the words a person reads. */
export function presenceLabel(availability: Availability): string {
  if (availability === "DoNotDisturb") return "Do not disturb";
  if (availability === "BeRightBack") return "Be right back";
  if (availability === "PresenceUnknown") return "Offline";
  return availability;
}
