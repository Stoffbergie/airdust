import type { MailProvider } from "@airdust/contracts";

import type { JumpPlace } from "../../workspace/workspaceTypes.ts";
import { type FillableIconName, Icon, type IconName, type IconSize } from "./icon.tsx";
import { MailProviderLogo } from "./mail-provider-logo.tsx";

/** Selectable icon identifiers for user mail accounts. */
export const ACCOUNT_ICON_OPTIONS: ReadonlyArray<{ readonly id: string; readonly label: string }> =
  [
    { id: "mail", label: "Mail" },
    { id: "briefcase", label: "Briefcase" },
    { id: "building", label: "Company" },
    { id: "home", label: "Home" },
    { id: "globe", label: "Web" },
    { id: "code", label: "Code" },
    { id: "star", label: "Star" },
    { id: "folder", label: "Folder" },
    { id: "shield", label: "Shield" },
    { id: "sparkles", label: "Sparkles" },
  ];

const SECTION_ICONS: Readonly<Record<JumpPlace, FillableIconName>> = {
  inbox: "chats",
  chats: "chats",
  calendar: "calendar",
  notes: "note",
  reminders: "reminders",
  agents: "agent",
  outbox: "outbox",
  "back-online": "cloud",
};

/** The icon of a part of the app, filled while that part is open. */
export function SectionNavIcon(props: {
  readonly id: JumpPlace;
  readonly isOpen?: boolean | undefined;
}) {
  return <Icon name={SECTION_ICONS[props.id]} filled={props.isOpen} />;
}

const ACCOUNT_ICONS: ReadonlyMap<string, IconName> = new Map([
  ["briefcase", "briefcase"],
  ["building", "building"],
  ["home", "home"],
  ["globe", "globe"],
  ["code", "code"],
  ["star", "star"],
  ["folder", "folder"],
  ["shield", "shield"],
  ["sparkles", "sparkles"],
]);

const LOGO_PX: Readonly<Record<IconSize, number>> = { tiny: 12, small: 14, medium: 16, large: 18 };

/** The icon picked for an account. The standard one is the logo of its provider, or an envelope. */
export function AccountGlyph({
  icon,
  provider,
  size = "small",
  className = "opacity-75",
}: {
  readonly icon?: string | undefined;
  readonly provider?: MailProvider | undefined;
  readonly size?: IconSize | undefined;
  readonly className?: string | undefined;
}) {
  const chosen = ACCOUNT_ICONS.get(icon ?? "mail");
  if (chosen === undefined && provider !== undefined) {
    return <MailProviderLogo provider={provider} size={LOGO_PX[size]} />;
  }
  return <Icon name={chosen ?? "mail"} size={size} className={className} />;
}
