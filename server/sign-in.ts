import { createHash } from "node:crypto";
import { FeedError, type Credential, type Wire } from "./feeds.js";

/**
 * Connecting an account by signing in to it, with no key to find or paste.
 *
 * Stripe and Square only let an app they have approved show that button.
 * Composio has such apps, keeps the sign-in alive, and passes a request on
 * with it attached. So what is kept here is not a key at all but the name of
 * a sign-in, which is of no use to anybody without Tend's own Composio key.
 *
 * Nothing above this knows the difference. It gives a feed a Wire, the same
 * as the network is, and the feed reads Stripe or Square exactly as it does
 * with a key. Another go-between would be another file like this one.
 *
 * What is asked for is only ever to look, twice over: the sign-in asks for
 * permission to read and nothing else, and this refuses to pass on anything
 * that is not a question. QuickBooks has no such permission to ask for, so
 * there it is this refusal alone that keeps it to looking.
 */
const HOME =
  (process.env.COMPOSIO_BASE_URL || "https://backend.composio.dev") +
  "/api/v3.1";

type Way = {
  toolkit: string;
  scopes: string[];
  /** What the arrangement is called, where it can't be said to only read. */
  name?: string;
};
const WAYS: Record<string, Way> = {
  stripe: { toolkit: "stripe", scopes: ["read_only"] },
  square: {
    toolkit: "square",
    scopes: [
      "MERCHANT_PROFILE_READ",
      "PAYMENTS_READ",
      "PAYOUTS_READ",
      "DISPUTES_READ",
    ],
  },
  quickbooks: {
    toolkit: "quickbooks",
    scopes: ["com.intuit.quickbooks.accounting"],
    name: "Tend, the books and not payments",
  },
};
// What was sold and what was paid into the bank are one sign-in at Square.
WAYS["square-payouts"] = WAYS.square;

/** Which feeds one sign-in opens. */
export const openedBy = (feed: string) =>
  WAYS[feed] === WAYS.square ? ["square", "square-payouts"] : [feed];

const ourKey = () =>
  process.env.TEND_OFFLINE === "1" ? "" : (process.env.COMPOSIO_API_KEY ?? "");
export const canSignIn = (feed: string) => !!ourKey() && !!WAYS[feed];
export const signedIn = (credential: Credential) => !!credential.signIn;

/** Who is signing in, as far as anybody outside is told. */
export const ownerOf = (workspace: string) =>
  "tend_" + createHash("sha256").update(workspace).digest("hex").slice(0, 32);

const OURS =
  "Tend could not use its own sign-in service. Its key needs a look.";
async function compose<T>(
  wire: Wire,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const answer = await wire(HOME + path, {
    method: init.method ?? "GET",
    headers: { "x-api-key": ourKey(), "Content-Type": "application/json" },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!answer.ok) {
    // Theirs to read, on this computer. It names nothing a shop owner knows.
    // Not which sign-in, because that is as good as its key to us.
    console.error(`Composio ${/^\/\w+/.exec(path)?.[0]}:`, answer.status);
    throw new FeedError(
      answer.status === 401 || answer.status === 403
        ? OURS
        : "The sign-in service did not answer as it should. Try again in a moment.",
      0,
      true,
    );
  }
  return JSON.parse(await answer.text()) as T;
}

const NAME = "Tend, read only";
const configs = new Map<string, string>();
/** The arrangement a sign-in is made under: Composio's own app, asking only
 *  to read. Made the first time, and never one that asks for more. */
async function arrangement(wire: Wire, way: Way) {
  const known = configs.get(way.toolkit),
    name = way.name ?? NAME;
  if (known) return known;
  const { items } = await compose<{ items: { id: string; name: string }[] }>(
    wire,
    `/auth_configs?toolkit_slug=${way.toolkit}&search=${encodeURIComponent(name)}&limit=50`,
  );
  let id = items.find((one) => one.name === name)?.id;
  if (!id) {
    const made = await compose<{ auth_config: { id: string } }>(
      wire,
      "/auth_configs",
      {
        method: "POST",
        body: {
          toolkit: { slug: way.toolkit },
          auth_config: {
            type: "use_composio_managed_auth",
            name,
            // One string with commas is how they document it.
            credentials: { scopes: way.scopes.join(",") },
          },
        },
      },
    );
    id = made.auth_config.id;
  }
  configs.set(way.toolkit, id);
  return id;
}

/** A page to sign in on, and the name of the sign-in it will make. */
export async function startSignIn(feed: string, workspace: string, wire: Wire) {
  const way = WAYS[feed];
  if (!way || !ourKey())
    throw new Error("That account cannot be connected by signing in here.");
  const made = await compose<{
    redirect_url: string;
    connected_account_id: string;
  }>(wire, "/connected_accounts/link", {
    method: "POST",
    body: {
      auth_config_id: await arrangement(wire, way),
      user_id: ownerOf(workspace),
    },
  });
  if (!/^https:\/\//.test(made.redirect_url ?? ""))
    throw new Error("There was no page to sign in on. Try again in a moment.");
  return { page: made.redirect_url, signIn: made.connected_account_id };
}

/** How it is going. Only a sign-in that says it is active is one. */
export async function signInState(signIn: string, wire: Wire) {
  const { status } = await compose<{ status: string }>(
    wire,
    `/connected_accounts/${encodeURIComponent(signIn)}`,
  );
  if (status === "ACTIVE") return "done" as const;
  return ["FAILED", "EXPIRED", "REVOKED"].includes(status)
    ? ("stopped" as const)
    : ("waiting" as const);
}

/**
 * What else a feed has to know about a sign-in. For QuickBooks that is which
 * company was picked, because it is part of every address there.
 *
 * Composio keeps it with the sign-in and does not write down where. So it is
 * looked for by name, and it has to look like one. Not found, it is left out,
 * and the feed says so instead of asking about a company it made up.
 */
export async function learnedFrom(
  feed: string,
  signIn: string,
  wire: Wire,
): Promise<Credential> {
  if (feed !== "quickbooks") return {};
  const account = await compose<unknown>(
    wire,
    `/connected_accounts/${encodeURIComponent(signIn)}`,
  );
  const look = (at: unknown, deep = 0): string => {
    if (!at || typeof at !== "object" || deep > 6) return "";
    for (const [key, value] of Object.entries(at))
      if (
        /^realm_?id$/i.test(key) &&
        // Sent as a number, a long one has lost its last digits already.
        (typeof value === "string" || Number.isSafeInteger(value)) &&
        /^\d{4,30}$/.test(String(value))
      )
        return String(value);
    for (const value of Object.values(at)) {
      const found = look(value, deep + 1);
      if (found) return found;
    }
    return "";
  };
  const company = look(account);
  return company ? { company } : {};
}

/** Ends it at both ends, so that disconnecting really does. */
export const endSignIn = (signIn: string, wire: Wire) =>
  compose(
    wire,
    `/connected_accounts/${encodeURIComponent(signIn)}?revoke_on_delete=true`,
    { method: "DELETE" },
  );

/** Something on our side of it. Not a 5xx, which would be put down to
 *  Stripe or Square and tried over and over. */
const NOT_THEIRS = 424;
const refusal = (status: number, message: string) => ({
  ok: false,
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify({ message }),
});

/**
 * The way to the provider for this credential: straight there with a key,
 * or through the sign-in.
 */
export function wireFor(
  credential: Credential,
  workspace: string,
  wire: Wire,
): Wire {
  if (!signedIn(credential)) return wire;
  return async (url, init) => {
    if ((init?.method ?? "GET") !== "GET" || init?.body)
      throw new Error("Tend only ever reads from a connected account.");
    if (!ourKey()) return refusal(NOT_THEIRS, OURS);
    const at = new URL(url);
    const parameters = [
      ...[...at.searchParams].map(([name, value]) => ({
        name,
        value,
        type: "query",
      })),
      ...Object.entries(init?.headers ?? {})
        // Theirs is put on at the other end. There is none here to send.
        .filter(([name]) => !/^(authorization|content-type)$/i.test(name))
        .map(([name, value]) => ({ name, value, type: "header" })),
    ];
    const passed = await wire(`${HOME}/tools/execute/proxy`, {
      method: "POST",
      headers: { "x-api-key": ourKey(), "Content-Type": "application/json" },
      body: JSON.stringify({
        connected_account_id: credential.signIn,
        user_id: ownerOf(workspace),
        endpoint: at.origin + at.pathname,
        method: "GET",
        parameters,
      }),
    });
    const text = await passed.text();
    if (!passed.ok) {
      if (passed.status === 429 || passed.status >= 500)
        return refusal(
          passed.status,
          "The sign-in service is busy. It will be tried again.",
        );
      if (passed.status === 401 || passed.status === 403)
        return refusal(NOT_THEIRS, OURS);
      // Whether the sign-in has ended is not in how a request is turned
      // down, so it is asked. Only then is signing in again what mends it.
      const state = await signInState(credential.signIn, wire).catch(
        () => "stopped" as const,
      );
      return state === "done"
        ? refusal(NOT_THEIRS, "The sign-in service would not pass that on.")
        : refusal(401, "The sign-in has ended. Sign in again to carry on.");
    }
    const answer = JSON.parse(text) as {
      data?: unknown;
      status: number;
      headers?: Record<string, string>;
    };
    const headers = new Map(
      Object.entries(answer.headers ?? {}).map(([name, value]) => [
        name.toLowerCase(),
        String(value),
      ]),
    );
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      headers: {
        get: (name: string) => headers.get(name.toLowerCase()) ?? null,
      },
      text: async () =>
        typeof answer.data === "string"
          ? answer.data
          : JSON.stringify(answer.data ?? {}),
    };
  };
}
