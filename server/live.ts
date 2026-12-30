import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { Taken } from "./edit-marks.js";
import type { Role } from "./rights.js";

/**
 * Who has a workspace open right now, and telling them what happens in it.
 *
 * Each page holds one stream open. What goes down it is small: who is here
 * and which cells they are on, and that something changed, which the page
 * then fetches the way it fetches everything. It knows nothing of the rest of
 * the server, so that whatever changes something can say so.
 *
 * This is kept in memory by the one server there is. Two would each know of
 * the people on their own.
 */
export type Spot = {
  /** Which workbook, because a workspace can show more than one. */
  book: string;
  sheet: string;
  range: string;
  typing: boolean;
};
export type Here = {
  /** One open page. Somebody with two open is here twice. */
  id: string;
  person: string;
  name: string;
  role: Role;
  /** Null while no sheet is in front of them. */
  at: Spot | null;
};
export type Message =
  /** Somebody saved, or an answer or a payment arrived. */
  | { type: "moved"; revision: number }
  /** An agent started, took a step or finished, for somebody else. */
  | {
      type: "run";
      id: string;
      agent: string;
      /** What it is called and how it looks, because one of somebody's own
       *  is not known to everybody. */
      called: string;
      avatar?: { shape: string; color: string };
      /** Who asked it. */
      name: string;
      running: boolean;
    }
  /** Somebody typed. Whoever did it is told as well, for the order. */
  | { type: "edit"; doc: string; edit: Taken }
  /** What is typed can't be put away, and why. */
  | { type: "stuck"; says: string }
  /** Somebody was let in, taken out, or can do something else now. */
  | { type: "people" };

type Page = Here & {
  key: string;
  /** Null for the moment it takes a page to come back. */
  line: ServerResponse | null;
  beat?: NodeJS.Timeout;
  over?: NodeJS.Timeout;
};
type Room = { pages: Map<string, Page>; due?: NodeJS.Timeout };
const rooms = new Map<string, Room>();

/** What happens in one of these is said once. */
const A_MOMENT = 60;
/** Something has to come down a line now and then or it is taken for dead. */
const A_BEAT = 20_000;
/** Then the page asks for a new one, and is asked who it is again. */
const A_WHILE = 4 * 60_000;
/** A page that comes straight back never left. */
const GRACE = 5_000;
/** Somebody with more pages open than this loses the oldest. */
const MOST_PAGES = 8;
/** Said to a line nobody reads any more, and it is let go. */
const TOO_MUCH = 1024 * 1024;

const keyOf = (person: string, tab: string) => `${person} ${tab}`;
/** Written to after it ended, a line would take the whole server with it. */
function write(line: ServerResponse | null, words: string) {
  if (!line || line.writableEnded || line.destroyed) return;
  if (line.writableLength > TOO_MUCH) return void line.destroy();
  line.write(words);
}
const say = (page: Page, type: string, body: unknown) =>
  write(page.line, `event: ${type}\ndata: ${JSON.stringify(body)}\n\n`);
/** Everybody but the one reading: their own other pages are not company. */
function sayHere(room: Room, page: Page) {
  say(page, "here", {
    here: [...room.pages.values()]
      .filter((one) => one.person !== page.person)
      .map(({ id, person, name, role, at }) => ({
        id,
        person,
        name,
        role,
        at,
      })),
  });
}
function changed(room: Room) {
  room.due ??= setTimeout(() => {
    room.due = undefined;
    for (const page of room.pages.values()) sayHere(room, page);
  }, A_MOMENT).unref();
}
function stop(page: Page) {
  clearInterval(page.beat);
  clearTimeout(page.over);
  const { line } = page;
  page.line = null;
  if (!line || line.destroyed) return;
  line.end();
  // Somebody who stopped reading never lets it finish.
  setTimeout(() => line.destroy(), GRACE).unref();
}
/** Their line is gone, and they may be on their way back. */
function away(workspace: string, room: Room, page: Page) {
  stop(page);
  page.over = setTimeout(() => forget(workspace, room, page), GRACE).unref();
}
function forget(workspace: string, room: Room, page: Page) {
  stop(page);
  if (room.pages.get(page.key) !== page) return;
  room.pages.delete(page.key);
  if (room.pages.size) changed(room);
  else {
    clearTimeout(room.due);
    rooms.delete(workspace);
  }
}

/** Hold a line open to one page. */
export function listen(
  line: ServerResponse,
  who: {
    workspace: string;
    person: string;
    name: string;
    role: Role;
    tab: string;
  },
) {
  // They can be gone again by the time it is known who they are, and then
  // nothing would ever say so.
  if (line.destroyed || !line.socket || line.socket.destroyed) return;
  line.on("error", () => {});
  line.writeHead(200, {
    "Content-Type": "text/event-stream",
    // Otherwise the web server in front holds it back to make it smaller.
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  line.write("retry: 1500\n\n");
  let room = rooms.get(who.workspace);
  if (!room) rooms.set(who.workspace, (room = { pages: new Map() }));
  const key = keyOf(who.person, who.tab),
    before = room.pages.get(key);
  if (before) stop(before);
  const page: Page = {
    id: before?.id ?? randomUUID(),
    key,
    person: who.person,
    name: who.name,
    role: who.role,
    at: before?.at ?? null,
    line,
  };
  // Put last, so that the oldest of somebody's pages is the first of them.
  room.pages.delete(key);
  room.pages.set(key, page);
  const theirs = [...room.pages.values()].filter(
    (one) => one.person === who.person,
  );
  // A page they closed or loaded again is not a second one of them.
  for (const [i, old] of theirs.entries())
    if (!old.line || i < theirs.length - MOST_PAGES)
      forget(who.workspace, room, old);
  const here = room;
  page.beat = setInterval(() => write(line, ": \n\n"), A_BEAT).unref();
  page.over = setTimeout(
    () => away(who.workspace, here, page),
    A_WHILE,
  ).unref();
  line.on("close", () => {
    if (page.line === line) away(who.workspace, here, page);
  });
  say(page, "hello", {});
  sayHere(room, page);
  changed(room);
}

/** Where somebody is now. False for a page that has no line open. */
export function stand(
  workspace: string,
  person: string,
  tab: string,
  at: Spot | null,
): boolean {
  const room = rooms.get(workspace),
    page = room?.pages.get(keyOf(person, tab));
  if (!room || !page?.line) return false;
  page.at = at;
  changed(room);
  return true;
}

/** Tell everybody who has it open, or everybody but one of them. */
export function tell(workspace: string, message: Message, except?: string) {
  const { type, ...body } = message;
  for (const page of rooms.get(workspace)?.pages.values() ?? [])
    if (page.person !== except) say(page, type, body);
}

/**
 * What somebody may do here has changed, or they are out. Their lines end at
 * once: a page that is still let in comes back by itself, as what it is now.
 */
export function letGo(workspace: string, person: string) {
  const room = rooms.get(workspace);
  if (!room) return;
  for (const page of [...room.pages.values()])
    if (page.person === person) forget(workspace, room, page);
}
/** The workspace is gone, or the server is stopping. */
export function closeAll(workspace?: string) {
  for (const [id, room] of [...rooms])
    if (!workspace || id === workspace)
      for (const page of [...room.pages.values()]) forget(id, room, page);
}
