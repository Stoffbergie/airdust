// @effect-diagnostics globalDate:off
import type { MailTargetFolder } from "../../mailApp.ts";
import { lookupMoveStart } from "../reading/mailEnvelopeLookup.ts";
import type { StoredMailIdentity } from "../store/mailIdentity.ts";

/** What Apple Mail was given to move, as its conversation leaves the store once it is moved. */
interface GivenMove {
  readonly id: number;
  readonly messages: ReadonlyArray<StoredMailIdentity>;
  readonly sender: string;
  /** The inbox all its messages were in, or nothing when it is not certain which that was. */
  readonly inboxPath: ReadonlyArray<string> | undefined;
  readonly otherCopies: ReadonlyArray<string>;
  /** When Apple Mail was last done with it. */
  endedAt: number;
  /** Set once it was asked to move it back. Putting the conversation away again stops that. */
  back: "asked" | "stopped" | undefined;
}

interface MoveBack {
  readonly folder: MailTargetFolder;
  readonly messages: ReadonlyArray<StoredMailIdentity>;
}

/** How many moves can still be moved back. */
const KEPT_MOVES = 200;

function samePath(a: GivenMove, b: GivenMove): boolean {
  return a.inboxPath?.join("/") === b.inboxPath?.join("/");
}

/** Remembers what Apple Mail was given to move since Airdust started, to move it back later. */
export class GivenMailMoves {
  private readonly startedAt = Date.now();
  private lastId = Date.now();
  /** The last move that was asked for, by conversation. */
  private readonly idOfLast = new Map<string, number>();
  private readonly given = new Map<number, GivenMove & { readonly inboxId: string }>();

  /** Starts a move. Gives it a number that is higher than that of every earlier one. */
  start(inboxId: string): void {
    this.lastId += 1;
    this.idOfLast.set(inboxId, this.lastId);
    this.stopBacks(inboxId);
  }

  readLastId(inboxId: string): number | undefined {
    return this.idOfLast.get(inboxId);
  }

  stopBacks(inboxId: string): void {
    for (const move of this.listOf(inboxId)) if (move.back === "asked") move.back = "stopped";
  }

  /** Remembers a move as Apple Mail gets it. Returns false when an earlier try of it was. */
  note(inboxId: string, messages: GivenMove["messages"], sender: string): boolean {
    const id = this.idOfLast.get(inboxId);
    if (id === undefined || this.given.has(id)) return false;
    const start = lookupMoveStart(messages);
    if (start === undefined) return false;
    const move = { id, inboxId, messages, sender, ...start, endedAt: 0, back: undefined };
    this.given.set(id, move);
    const [oldest] = this.given.keys();
    if (this.given.size > KEPT_MOVES && oldest !== undefined) this.given.delete(oldest);
    return true;
  }

  end(inboxId: string): void {
    const move = this.given.get(this.idOfLast.get(inboxId) ?? 0);
    if (move !== undefined) move.endedAt = Date.now();
  }

  /** Forgets the last move, which never got to Apple Mail. */
  forgetLast(inboxId: string): void {
    const id = this.idOfLast.get(inboxId) ?? 0;
    if (this.given.get(id)?.back === undefined) this.given.delete(id);
  }

  forgetBacks(inboxId: string): void {
    for (const { id, back } of this.listOf(inboxId)) if (back === "asked") this.given.delete(id);
  }

  isComingBack(inboxId: string): boolean {
    return this.listOf(inboxId).some(({ back }) => back === "asked");
  }

  /**
   * Asks for every move since the one with this number back, and for what was stopped on its way.
   * Returns nothing when there is none, and "unsure" when it is not certain where they came from.
   */
  askBack(inboxId: string, since: number | undefined): MoveBack | "unsure" | undefined {
    const moves = this.listOf(inboxId);
    const isMeant = ({ id, back }: GivenMove) =>
      back === "stopped" || (back === undefined && since !== undefined && id >= since);
    if (!moves.some(isMeant)) return undefined;
    const wanted = moves.filter((move) => isMeant(move) || move.back === "asked");
    const [first] = wanted;
    if (first?.inboxPath === undefined) return "unsure";
    if (!wanted.every((move) => samePath(move, first))) return "unsure";
    for (const move of wanted) move.back = "asked";
    const messages = new Map(
      wanted.flatMap((move) => move.messages).map((message) => [message.external_id, message]),
    );
    const folder = {
      name: "Inbox",
      path: first.inboxPath,
      isNew: false,
      backFrom: first.sender,
      otherCopies: wanted.flatMap((move) => move.otherCopies),
    };
    return { folder, messages: [...messages.values()] };
  }

  /** When Apple Mail was last done with what is moved back, or Airdust started when it was before. */
  readEndedAt(inboxId: string): number {
    const asked = this.listOf(inboxId).filter(({ back }) => back === "asked");
    return asked.length === 0 ? this.startedAt : Math.max(...asked.map((move) => move.endedAt));
  }

  private listOf(inboxId: string) {
    return [...this.given.values()].filter((move) => move.inboxId === inboxId);
  }
}
