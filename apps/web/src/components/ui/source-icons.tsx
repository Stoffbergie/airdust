import {
  Briefcase,
  Building2,
  Calendar,
  CheckSquare,
  Cloud,
  Code2,
  FileText,
  Folder,
  Globe,
  Home,
  Inbox,
  Mail,
  MessageSquare,
  Shield,
  Sparkles,
  Star,
  Sun,
  Upload,
} from "lucide-react";

import type { MailProvider } from "@airdust/contracts";

import type { NavSection } from "../../lib/workspaceTypes.ts";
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

/** Renders the shared navigation icon used in both expanded and collapsed sidebars. */
export function SectionNavIcon({
  id,
  size = 15.5,
  strokeWidth = 2,
}: {
  readonly id: NavSection;
  readonly size?: number | undefined;
  readonly strokeWidth?: number | undefined;
}) {
  switch (id) {
    case "inbox":
      return <Inbox size={size} strokeWidth={strokeWidth} />;
    case "chats":
      return <MessageSquare size={size} strokeWidth={strokeWidth} />;
    case "calendar":
      return <Calendar size={size} strokeWidth={strokeWidth} />;
    case "notes":
      return <FileText size={size} strokeWidth={strokeWidth} />;
    case "reminders":
      return <CheckSquare size={size} strokeWidth={strokeWidth} />;
    case "agents":
      return <Sun size={size} strokeWidth={strokeWidth} />;
    case "outbox":
      return <Upload size={size} strokeWidth={strokeWidth} />;
    case "back-online":
      return <Cloud size={size} strokeWidth={strokeWidth} />;
  }
}

/** The icon picked for an account. The standard one is the logo of its provider, or an envelope. */
export function AccountGlyph({
  icon,
  provider,
  size = 14,
  className = "shrink-0 opacity-75",
}: {
  readonly icon?: string | undefined;
  readonly provider?: MailProvider | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}) {
  const props = { size, strokeWidth: 1.9, className };
  switch (icon ?? "mail") {
    case "briefcase":
      return <Briefcase {...props} />;
    case "building":
      return <Building2 {...props} />;
    case "home":
      return <Home {...props} />;
    case "globe":
      return <Globe {...props} />;
    case "code":
      return <Code2 {...props} />;
    case "star":
      return <Star {...props} />;
    case "folder":
      return <Folder {...props} />;
    case "shield":
      return <Shield {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
    default:
      if (provider !== undefined) return <MailProviderLogo provider={provider} size={size} />;
      return <Mail {...props} />;
  }
}
