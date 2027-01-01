import { splitWebLinks } from "@airdust/shared/links/webLinks";

import { ExternalLink } from "../../links/ExternalLink.tsx";

function LinkedText({ text }: { readonly text: string }) {
  return splitWebLinks(text).map((piece) =>
    piece.href === undefined ? (
      piece.text
    ) : (
      <ExternalLink key={piece.start} href={piece.href}>
        {piece.text}
      </ExternalLink>
    ),
  );
}

/** The text of a mail without HTML. A preview may end inside an address, so it has no links. */
export function MailParagraphs(props: {
  readonly messageId: string;
  readonly paragraphs: ReadonlyArray<string>;
  readonly isPreview: boolean;
}) {
  return props.paragraphs.map((paragraph, idx) => (
    <p
      key={`${props.messageId}-p-${String(idx)}`}
      className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap"
    >
      {props.isPreview ? paragraph : <LinkedText text={paragraph} />}
    </p>
  ));
}
