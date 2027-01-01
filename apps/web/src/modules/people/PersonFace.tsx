import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import type { EventPerson } from "../calendar/eventForm/eventForm.ts";

/** The picture of a person, or their initials. */
export function PersonFace(props: { readonly person: EventPerson; readonly className: string }) {
  const { initials, tint, avatarUrl } = props.person;
  return (
    <span className={`inline-flex shrink-0 ${props.className}`}>
      <AvatarBadge size="fill" initials={initials} tint={tint} avatarUrl={avatarUrl} />
    </span>
  );
}
