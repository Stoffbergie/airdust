import {
  Bot,
  Briefcase,
  Building2,
  Calendar,
  CheckSquare,
  Code2,
  FileText,
  Folder,
  Globe,
  Hash,
  Home,
  Inbox,
  Mail,
  MessageSquare,
  Shield,
  Sparkles,
  Star,
  Sun,
  Terminal,
  Users,
} from "lucide-react";

import type { ConfiguredSourceId, NavSection } from "../../lib/workspaceTypes.ts";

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
  }
}

/** Renders a user-chosen account glyph without assuming Work/Personal classification. */
export function AccountGlyph({
  icon,
  size = 14,
  className = "shrink-0 opacity-75",
}: {
  readonly icon?: string | undefined;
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
      return <Mail {...props} />;
  }
}

const SOURCE_BADGE_STYLES: Record<
  ConfiguredSourceId,
  { readonly bg: string; readonly fg: string }
> = {
  mail: { bg: "bg-[#2563eb]/12", fg: "text-[#2563eb]" },
  calendar: { bg: "bg-[#dc2626]/12", fg: "text-[#dc2626]" },
  teams: { bg: "bg-[#4f46e5]/12", fg: "text-[#4f46e5]" },
  slack: { bg: "bg-[#9333ea]/12", fg: "text-[#9333ea]" },
  notes: { bg: "bg-[#ca8a04]/12", fg: "text-[#ca8a04]" },
  reminders: { bg: "bg-[#0284c7]/12", fg: "text-[#0284c7]" },
};

/** Renders the branded source tile icon used in Settings and Configure panels. */
export function SourceBrandIcon({
  sourceId,
  size = "sm",
}: {
  readonly sourceId: ConfiguredSourceId;
  readonly size?: "sm" | "md" | undefined;
}) {
  const style = SOURCE_BADGE_STYLES[sourceId];
  const boxCls = size === "md" ? "h-9 w-9 rounded-[10px]" : "h-7 w-7 rounded-[7px]";
  const iconSize = size === "md" ? 18 : 14.5;
  const renderIcon = () => {
    switch (sourceId) {
      case "mail":
        return <Mail size={iconSize} strokeWidth={2} />;
      case "calendar":
        return <Calendar size={iconSize} strokeWidth={2} />;
      case "teams":
        return <Users size={iconSize} strokeWidth={2} />;
      case "slack":
        return <Hash size={iconSize} strokeWidth={2.2} />;
      case "notes":
        return <FileText size={iconSize} strokeWidth={2} />;
      case "reminders":
        return <CheckSquare size={iconSize} strokeWidth={2} />;
    }
  };
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center ${boxCls} ${style.bg} ${style.fg}`}
    >
      {renderIcon()}
    </span>
  );
}

/** Renders the icon for Claude Desktop, Codex, or Another assistant in agent setup. */
export function AgentClientIcon({
  client,
  size = 13.5,
}: {
  readonly client: "claude" | "codex" | "other";
  readonly size?: number | undefined;
}) {
  if (client === "claude") return <Sparkles size={size} strokeWidth={2} />;
  if (client === "codex") return <Terminal size={size} strokeWidth={2} />;
  return <Bot size={size} strokeWidth={2} />;
}
