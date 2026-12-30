import { useSyncExternalStore, type CSSProperties } from "react";
import type { AgentDef } from "../../server/agent-defs";
import { inPerson, type OthersSource, type Spot } from "../live";
import { AgentFace } from "./AgentAvatar";
import { colorOf, PersonFace } from "./PersonFace";

/** Who else has this open, beside its name. Pressing one goes to them. */
export function HereNow({
  source,
  book,
  working,
  most,
  onGo,
  onAll,
}: {
  source: OthersSource;
  /** The workbook in front of whoever is looking. */
  book: string;
  /** Agents at work for the others. */
  working: {
    id: string;
    def?: Pick<AgentDef, "id" | "avatar">;
    name: string;
    who: string;
  }[];
  /** How many there is room for. */
  most: number;
  onGo: (at: Spot) => void;
  /** The rest of them. */
  onAll: () => void;
}) {
  const here = inPerson(
    useSyncExternalStore(source.subscribe, source.others, source.others),
  );
  if (!here.length && !working.length) return null;
  const more = here.slice(most);
  return (
    <ul className="here-now" aria-label="Here now">
      {working.map((one) => (
        <li
          key={one.id}
          className="here-now-agent"
          title={`${one.name} is working for ${one.who}`}
        >
          <AgentFace def={one.def} size={24} state="working" />
          <span className="sr-only">
            {one.name} is working for {one.who}
          </span>
        </li>
      ))}
      {here.slice(0, most).map((one) => {
        const there = one.at?.book === book ? one.at : null,
          says = there
            ? `${one.name} is on ${there.sheet}, ${there.range}`
            : one.at
              ? `${one.name} has another workbook open`
              : `${one.name} is here`;
        return (
          <li
            key={one.person}
            style={{ "--other": colorOf(one.name) } as CSSProperties}
          >
            {there ? (
              <button
                type="button"
                title={`${says}. Go there`}
                aria-label={`${says}. Go there`}
                onClick={() => onGo(there)}
              >
                <PersonFace name={one.name} size={26} />
              </button>
            ) : (
              <span title={says}>
                <PersonFace name={one.name} size={26} />
                <span className="sr-only">{says}</span>
              </span>
            )}
          </li>
        );
      })}
      {more.length > 0 && (
        <li className="here-now-more">
          <button
            type="button"
            title={more.map((one) => one.name).join(", ")}
            aria-label={`Also here: ${more.map((one) => one.name).join(", ")}`}
            onClick={onAll}
          >
            +{more.length}
          </button>
        </li>
      )}
    </ul>
  );
}
