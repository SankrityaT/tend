import { useEffect, useState } from "react";
import { api } from "../api";

type One = { topic: string; subject: string; value: string; why: string };
const named = (subject: string) =>
  subject.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

/**
 * What Tend worked out for itself, or was told once, about who pays this
 * business. Nothing it goes by is kept out of sight, and any of it can be
 * taken back.
 */
export function Learned({ busy }: { busy: boolean }) {
  const [all, setAll] = useState<One[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let here = true;
    api<One[]>("/knowledge/learned").then(
      (found) => here && setAll(found),
      (e: Error) => here && setError(e.message),
    );
    return () => {
      here = false;
    };
  }, []);
  const forget = async (one: One) => {
    setError("");
    try {
      await api("/knowledge/forget", { subject: one.subject });
      setAll((was) => was?.filter((other) => other !== one) ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!all && !error) return null;
  return (
    <section className="tend-part" aria-label="Who pays you">
      <header className="tend-part-head">
        <div>
          <h2>Who pays you</h2>
          <p>
            {all?.length
              ? "Learned from your files and your answers. Forget one, and I’ll ask you next time."
              : "Nothing yet. I learn this from your bank lines, and ask when I can’t tell."}
          </p>
        </div>
      </header>
      {!!all?.length && (
        <ul className="tend-rows">
          {all.map((one) => (
            <li key={one.subject} className="learned">
              <p>
                {named(one.subject)} is <b>{one.value}</b>
                <small>{one.why[0].toUpperCase() + one.why.slice(1)}</small>
              </p>
              <button
                type="button"
                className="t-button t-button-ghost t-button-small"
                aria-label={`Forget what ${named(one.subject)} is`}
                disabled={busy}
                onClick={() => void forget(one)}
              >
                Forget
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="tend-wrong" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
