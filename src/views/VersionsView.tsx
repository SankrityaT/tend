import { place } from "../place";
import { PersonFace } from "../ui/PersonFace";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/buttons/button";
import type { Version, VersionDetail } from "../../server/versions";
import type { SheetChange } from "../../server/compare";
import { api } from "../api";
import { useAgents } from "../AgentsContext";
import { useInitial } from "../SessionGate";
import { placeOf, type Place } from "../chat/refs";
import { SheetSnapshot } from "../chat/SheetSnapshot";
import { AgentFace } from "../ui/AgentAvatar";
import { agentColor } from "../agents";
import { Icon } from "../ui/Icon";
import { useWorkbook } from "../useWorkbook";

/**
 * How the workbook was, each time it changed: who changed it, what that did,
 * and the way back.
 *
 * What a version changed is drawn on the sheet itself, with the cells ringed,
 * because "3 cells changed" is the answer to a question nobody has. And going
 * back says what else it would undo before it is pressed, since that is the
 * part people find out about too late.
 */

const day = new Intl.DateTimeFormat("en", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const time = new Intl.DateTimeFormat("en", {
  hour: "numeric",
  minute: "2-digit",
});
function dayOf(at: string) {
  const then = new Date(at),
    now = new Date();
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((midnight(now) - midnight(then)) / 86_400_000);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : day.format(then);
}
/** Enough to find what happened lately. The rest is a press away. */
const FEW = 6;
const nameOf = (one: Version) =>
  !one.doer
    ? "You"
    : "feed" in one.doer
      ? one.doer.feed
      : "people" in one.doer
        ? "Several people"
        : one.doer.name;

/** Who let an agent's work in. Nobody named is the owner. */
const saidYes = (yes?: { person: string; name: string }) =>
  !yes || yes.name === "you"
    ? yes || place() === null
      ? ", with your yes"
      : ", with the owner’s yes"
    : `, with ${yes.name}’s yes`;

export function VersionsView({
  revision,
  workbookName,
  selected,
  busy,
  onRestore,
  onOpen,
}: {
  revision: number;
  workbookName: string;
  /** Opened on this one, when something else pointed at it. */
  selected?: string | null;
  busy: boolean;
  /** Resolves false when it was refused. */
  onRestore: (id: string) => Promise<boolean>;
  onOpen: (place: Place) => void;
}) {
  const agents = useAgents();
  const me = useInitial();
  const [list, setList] = useState<Version[] | null>(null);
  const [picked, setPicked] = useState<string | null>(selected ?? null);
  const [all, setAll] = useState(false);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setList(await api<Version[]>("/versions"));
    } catch (e) {
      setError((e as Error).message);
      setList((current) => current ?? []);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, revision]);

  const shown = list?.find((one) => one.id === picked) ?? null;
  useEffect(() => {
    if (!shown) return setDetail(null);
    let live = true;
    api<VersionDetail>(`/versions/${shown.id}`)
      .then((value) => live && setDetail(value))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [shown?.id, revision]);
  const book = useWorkbook(detail?.workbook, !!detail, 0);

  if (list && !list.length)
    return (
      <div className="tend-card month-first">
        <span className="t-empty-symbol" aria-hidden="true">
          <Icon name="history" size={20} />
        </span>
        <h2>Nothing has changed yet</h2>
        <p>
          From the first change on, every version of this workbook is kept here:
          yours, the agents’ and what connected accounts brought. You can always
          go back.
        </p>
      </div>
    );

  let last = "";
  const some = all ? (list ?? []) : (list ?? []).slice(0, FEW);
  return (
    <div className="versions">
      {error && (
        <p className="tend-wrong" role="alert">
          <Icon name="trouble" size={15} /> {error}
        </p>
      )}
      <ol className="versions-list" aria-label="Versions">
        {some.map((one) => {
          const heading = dayOf(one.at);
          const first = heading !== last;
          last = heading;
          const def =
            one.doer && "agent" in one.doer
              ? agents.find(
                  (a) => a.id === (one.doer as { agent: string }).agent,
                )
              : undefined;
          return (
            <li key={one.id}>
              {first && <p className="versions-day">{heading}</p>}
              <button
                type="button"
                className="versions-one"
                aria-expanded={one.id === shown?.id}
                onClick={() => setPicked(one.id === shown?.id ? null : one.id)}
              >
                <span
                  className={`versions-who${def || (one.doer && "person" in one.doer) ? " is-agent" : ""}`}
                  aria-hidden="true"
                >
                  {def ? (
                    <AgentFace def={def} size={26} />
                  ) : one.doer && "person" in one.doer ? (
                    <PersonFace name={one.doer.name} size={26} />
                  ) : one.doer ? (
                    <Icon name="link" size={14} />
                  ) : (
                    me
                  )}
                </span>
                <span>
                  <b>{one.says}</b>
                  <small>
                    {nameOf(one)}, {time.format(new Date(one.at))}
                    {one.current ? " · now" : ""}
                  </small>
                </span>
              </button>
              {one.id === shown?.id && look(shown)}
            </li>
          );
        })}
      </ol>
      {(list?.length ?? 0) > some.length && (
        <button
          type="button"
          className="t-button t-button-small versions-more"
          onClick={() => setAll(true)}
        >
          {`All ${list!.length} versions`}
        </button>
      )}
    </div>
  );

  function look(shown: Version) {
    return (
      <section className="tend-card versions-look" aria-label="This version">
        {detail?.id === shown.id ? (
          <>
            <header>
              <div>
                <h2>{shown.says}</h2>
                <p className="tend-quiet">
                  {nameOf(shown)}
                  {shown.doer && "agent" in shown.doer
                    ? saidYes(shown.doer.yes)
                    : ""}{" "}
                  on {day.format(new Date(shown.at))} at{" "}
                  {time.format(new Date(shown.at))}
                </p>
              </div>
              {!shown.current && (
                <Button
                  kind="main"
                  icons="line"
                  icon="undo"
                  off={busy ? "Something is still being saved" : false}
                  says={{
                    busy: "Going back",
                    done: "It is back",
                    failed: "Not changed. Try again",
                  }}
                  onPress={async () => {
                    const ok = await onRestore(shown.id);
                    if (ok) setPicked(null);
                    return ok;
                  }}
                >
                  Go back to this one
                </Button>
              )}
            </header>
            {shown.current ? (
              <p className="tend-quiet">This is the workbook as it is now.</p>
            ) : detail.since ? (
              <p className="tend-quiet">
                Going back also undoes what came after it:{" "}
                {detail.since.says.slice(0, 3).join(" ")}
                {detail.since.says.length > 3
                  ? ` And ${detail.since.says.length - 3} more sheets.`
                  : ""}{" "}
                The workbook as it is now is kept as a version too.
              </p>
            ) : (
              <p className="tend-quiet">
                Nothing in the cells is different from now.
              </p>
            )}
            {detail.did ? (
              <Changes
                sheets={detail.did.sheets}
                says={[
                  ...detail.did.sheetsAdded.map((name) => `${name} was added.`),
                  ...detail.did.sheetsGone.map(
                    (name) => `${name} was removed.`,
                  ),
                ]}
                model={book.model}
                workbookName={workbookName}
                color={
                  agents.find(
                    (a) =>
                      shown.doer &&
                      "agent" in shown.doer &&
                      a.id === shown.doer.agent,
                  )
                    ? agentColor(
                        agents.find(
                          (a) =>
                            a.id === (shown.doer as { agent: string }).agent,
                        )!,
                      )
                    : "var(--color-ink)"
                }
                onOpen={onOpen}
              />
            ) : (
              <p className="tend-quiet">
                This is how it was when Tend first saw it. It is never thrown
                away.
              </p>
            )}
          </>
        ) : (
          !error && (
            <p className="tend-quiet" role="status">
              Opening it…
            </p>
          )
        )}
      </section>
    );
  }
}

function Changes({
  sheets,
  says,
  model,
  workbookName,
  color,
  onOpen,
}: {
  sheets: SheetChange[];
  says: string[];
  model: ReturnType<typeof useWorkbook>["model"];
  workbookName: string;
  color: string;
  onOpen: (place: Place) => void;
}) {
  if (!sheets.length && !says.length)
    return (
      <p className="tend-quiet">
        It changed how the workbook looks, not what is in it.
      </p>
    );
  const names =
    model?.getWorksheetsProperties().map((sheet) => sheet.name) ?? [];
  return (
    <>
      {says.map((one) => (
        <p key={one} className="tend-quiet">
          {one}
        </p>
      ))}
      {sheets.slice(0, 3).map((sheet) => {
        const places = sheet.cells
          .map((cell) => placeOf(cell.at, names))
          .filter((place): place is Place => !!place);
        const total = sheet.changed + sheet.added + sheet.gone;
        return (
          <div key={sheet.sheet} className="versions-sheet">
            <h3>
              {sheet.sheet}: {total.toLocaleString()}{" "}
              {total === 1 ? "change" : "changes"}
            </h3>
            {model && places.length > 0 && (
              <SheetSnapshot
                model={model}
                workbookName={workbookName}
                places={places.slice(0, 8)}
                color={color}
                onOpen={onOpen}
              />
            )}
            <ul
              className="versions-cells"
              aria-label={`Changes on ${sheet.sheet}`}
            >
              {sheet.cells.slice(0, 8).map((cell) => (
                <li key={cell.at}>
                  <span>{cell.at.split("!").at(-1)}</span>
                  <span
                    className={`versions-was${cell.was ? "" : " is-empty"}`}
                  >
                    {cell.was || "empty"}
                  </span>
                  <Icon name="next" size={12} />
                  <span>{cell.now || "empty"}</span>
                </li>
              ))}
            </ul>
            {total > 8 && (
              <p className="tend-quiet">
                And {(total - 8).toLocaleString()} more on this sheet.
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}
