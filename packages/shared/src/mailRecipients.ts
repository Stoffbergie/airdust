/** Writes who a mail goes to on one line, saying who only gets a copy: `To a@x · Cc b@x`. */
export function labelRecipients(mail: {
  readonly to: string;
  readonly cc?: string | undefined;
  readonly bcc?: string | undefined;
}): string {
  const lists = { To: mail.to, Cc: mail.cc, Bcc: mail.bcc };
  return Object.entries(lists)
    .map(([label, list]) => ({
      label,
      people: (list ?? "").trim().replace(/(?<![\s,;])[\s,;]+$/, ""),
    }))
    .filter(({ people }) => people.length > 0)
    .map(({ label, people }) => `${label} ${people}`)
    .join(" · ");
}
