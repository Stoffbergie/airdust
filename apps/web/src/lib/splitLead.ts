const LONGEST_LEAD = 110;
const GREETING_RE =
  /^(?:hi|hey|hello|dear|good (?:morning|afternoon|evening))\b[^,.!?:]{0,40}[,.!]\s+(?=\S)/iu;
const FIRST_SENTENCE_RE = /^(.+?[.!?…])(?:["”’)]*)(?:\s+|$)(.*)$/su;

/**
 * Splits a message into its first sentence and the rest, without its greeting. The title leads when
 * there is no sentence short enough to do so.
 */
export function splitLead(
  title: string,
  text: string,
): { readonly lead: string; readonly rest: string } {
  const plain = text.replaceAll(/\s+/g, " ").trim();
  const message = plain.replace(GREETING_RE, "");
  const [, sentence = message, rest = ""] = FIRST_SENTENCE_RE.exec(message) ?? [];
  if (sentence === "" || sentence.length > LONGEST_LEAD) return { lead: title, rest: plain };
  const lead = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
  return { lead: lead.replace(/(?<!\.)\.$/, ""), rest };
}
