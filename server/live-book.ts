import type { Model } from "@ironcalc/wasm";
import { applyAll } from "./change-marks.js";
import {
  isArrival,
  meet,
  pageOf,
  type Area,
  type Group,
  type RefusedFor,
} from "./edit-marks.js";

/**
 * One workbook people are typing in at the same time.
 *
 * This is where the order is made. Whoever gets here first is first, and
 * everybody takes the changes in the order they have here, so everybody ends
 * with the same workbook. Two changes to one cell: the later one stands.
 *
 * It keeps nothing and knows nobody. server/live-books.ts does that.
 */
export class LiveBook {
  /** Where each page last moved rows, columns or sheets. */
  private shifted: { seq: number; page: string }[] = [];
  /** What Tend itself wrote lately, and where. */
  private arrived: { seq: number; touches: Area[] | null }[] = [];
  /** What was taken lately, so that one sent twice is taken once. */
  private taken = new Map<string, number>();

  constructor(
    readonly model: Model,
    /** Which run of changes this is. Another copy of the workbook has
     *  another, and what was meant for this one is not taken by that. */
    readonly doc: string,
    public seq: number,
    /** When something last moved before this was opened, by nobody known. */
    shifted = 0,
  ) {
    if (shifted) this.shifted.push({ seq: shifted, page: "" });
  }

  get lastShift() {
    return this.shifted.at(-1)?.seq ?? 0;
  }
  /** The place it has already, if it was taken before. */
  placeOf(id: string) {
    return this.taken.get(id);
  }

  /** Why it can't be, asked before anything is touched. */
  refuses(group: Group, base: number): RefusedFor | null {
    const page = pageOf(group.id);
    // Rows that moved are no news to the page that moved them. And somebody
    // who writes where a payment has just gone thought there was nothing.
    return this.shifted.some((one) => one.seq > base && one.page !== page) ||
      this.arrived.some(
        (one) => one.seq > base && meet(one.touches, group.touches),
      )
      ? "SHIFTED"
      : null;
  }

  /** Put it on. Throws if the engine won't have it, and then this copy may
   *  have half of it and is not to be used any more. What it returns is to
   *  be told to the others in its place. */
  put(group: Group): Group {
    const before = this.sheets();
    applyAll(
      this.model,
      group.diffs.map((one) => new Uint8Array(Buffer.from(one, "base64"))),
    );
    this.seq++;
    // Two that each added a sheet put it in the same place, and then the one
    // that was first is not where it was. Only here can that be seen.
    const now = this.sheets(),
      told =
        before.every((id, i) => now[i] === id) ||
        group.shifts.some((one) => "sheets" in one)
          ? group
          : { ...group, shifts: [...group.shifts, { sheets: true as const }] };
    this.note(told, this.seq);
    return told;
  }
  private sheets() {
    return this.model.getWorksheetsProperties().map((one) => one.sheet_id);
  }
  note(
    { id, shifts, touches }: Pick<Group, "id" | "shifts" | "touches">,
    seq: number,
  ) {
    this.taken.set(id, seq);
    if (this.taken.size > 2000)
      this.taken.delete(this.taken.keys().next().value!);
    if (isArrival(id)) {
      this.arrived.push({ seq, touches });
      this.arrived = this.arrived.slice(-200);
    }
    if (!shifts.length) return;
    this.shifted.push({ seq, page: pageOf(id) });
    this.shifted = this.shifted.slice(-200);
  }
}
