"use client";

import { useEffect, useState } from "react";
import { AuthShowcase } from "../../auth/AuthShowcase";
import { BrandMark } from "../../ui/Brand";
import "../../auth/auth.css";

type Details = { name: string; host: string; scopes: string[]; query: string };

export default function Connect() {
  const [details, setDetails] = useState<Details>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const controller = new AbortController();
    async function load() {
      const id = query.get("client_id");
      const host = new URL(query.get("redirect_uri") ?? "").host;
      if (!id || !query.has("sig")) throw new Error();
      const response = await fetch(
        "/api/auth/oauth2/public-client?client_id=" + encodeURIComponent(id),
        { signal: controller.signal },
      );
      if (response.status === 401)
        return location.replace("/sign-in" + location.search);
      if (!response.ok) throw new Error();
      const info = await response.json();
      setDetails({
        name: info.client_name || id,
        host: host || new URL(query.get("redirect_uri")!).protocol,
        scopes: (query.get("scope") ?? "").split(" "),
        query: query.toString(),
      });
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  async function decide(accept: boolean) {
    if (!details || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: details.query }),
      });
      if (response.status === 401)
        return location.replace("/sign-in" + location.search);
      if (!response.ok) throw new Error();
      const { url } = await response.json();
      if (!url) throw new Error();
      location.assign(url);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="tend-sign">
      <div className="tend-sign-main">
        <header className="tend-sign-top">
          <a className="tend-sign-brand" href="/">
            <span className="tend-sign-brand-mark">
              <BrandMark size={22} />
            </span>
            Tend
          </a>
        </header>
        <main className="tend-sign-body">
          <div className="tend-sign-panel" style={{ overflowWrap: "anywhere" }}>
            <h1 className="tend-sign-title">Connect to Tend?</h1>
            {failed ? (
              <p role="alert" className="tend-sign-lede">
                This request didn’t work. Start again in the app that sent you
                here.
              </p>
            ) : !details ? (
              <p role="status">Checking the request…</p>
            ) : (
              <>
                <p className="tend-sign-lede">
                  An app calling itself{" "}
                  <strong>
                    <bdi>{details.name}</bdi>
                  </strong>{" "}
                  wants access. You’ll go back to{" "}
                  <strong>
                    <bdi>{details.host}</bdi>
                  </strong>
                  . Only allow this if you trust that address.
                </p>
                <p className="tend-sign-lede">
                  {details.scopes.includes("tend:read") &&
                    "It can read your workbook. "}
                  {details.scopes.includes("tend:suggest") &&
                    "It can suggest changes. "}
                  {details.scopes.includes("offline_access") &&
                    "It can stay connected while you’re away. "}
                  Nothing changes until you say yes in Tend.
                </p>
                <div className="tend-sign-actions">
                  <button
                    className="tend-sign-primary"
                    disabled={busy}
                    onClick={() => void decide(true)}
                  >
                    Allow
                  </button>
                  <button
                    className="tend-sign-secondary"
                    disabled={busy}
                    onClick={() => void decide(false)}
                  >
                    No
                  </button>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
      <AuthShowcase />
    </div>
  );
}
