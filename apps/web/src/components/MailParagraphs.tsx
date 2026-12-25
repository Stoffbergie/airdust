import { splitWebLinks } from "../lib/webLinks.ts";
import { ExternalLink } from "./ExternalLink.tsx";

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

/** The text of a mail without HTML, with the web addresses in it as links. */
export function MailParagraphs(props: {
  readonly messageId: string;
  readonly paragraphs: ReadonlyArray<string>;
}) {
  return props.paragraphs.map((paragraph, idx) => (
    <p
      key={`${props.messageId}-p-${String(idx)}`}
      className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap"
    >
      <LinkedText text={paragraph} />
    </p>
  ));
}
