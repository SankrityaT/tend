import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from "node:crypto";
import { credentialOf, getConnection, seal, unseal } from "./connections.js";
import { requestScope } from "./context.js";
import type { Credential, Wire } from "./feeds.js";
import { aboutWebhooks, webhookKey } from "./feed-plaid.js";
import { pool } from "./store.js";

/**
 * Being told, instead of asking every hour.
 *
 * Stripe, Square and Plaid each call an address when something happens. That
 * call is treated as somebody ringing the bell and nothing more: who rang is
 * checked, and then the feed goes and gets what is new the way it always has.
 * Not one figure is taken from the call itself.
 *
 * That is what makes the awkward parts of webhooks harmless. They come
 * twice, late, out of order, or not at all, and a ring that means "go and
 * look" can do every one of those without the books being wrong. A forged
 * one, if it ever got past the signature, could only make this look sooner.
 * And the clock still goes round, so a ring that was lost costs an hour.
 */

export type Knock = {
  header: (name: string) => string | undefined;
  /** Exactly the bytes that came. Parsed and written again, they differ. */
  body: Buffer;
  /** The address they were told to call, which Square signs as well. */
  address: string;
  /** What the provider signs with, where it gives one out. */
  secret: string;
  /** Fetches a key of Plaid's by its id. */
  key: (id: string) => Promise<JsonWebKey | null>;
  now: number;
};

/** What somebody has to do to have it ring, and how it is told apart from
 *  anybody else ringing. */
export type Bell = {
  /** What to paste back, or nothing where it is all done for them. */
  secret: { label: string; hint: string } | null;
  steps: string[];
  real: (knock: Knock) => boolean | Promise<boolean>;
};

const FIVE_MINUTES = 300;
const same = (a: string, b: string) => {
  const one = Buffer.from(a),
    other = Buffer.from(b);
  return one.length === other.length && timingSafeEqual(one, other);
};

function fromStripe({ header, body, secret, now }: Knock) {
  const parts = (header("stripe-signature") ?? "")
    .split(",")
    .map((part) => part.trim().split("=") as [string, string]);
  const at = parts.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d+$/.test(at) || Math.abs(now / 1000 - Number(at)) > FIVE_MINUTES)
    return false;
  const ours = createHmac("sha256", secret)
    .update(`${at}.`)
    .update(body)
    .digest("hex");
  // Two of them while a secret is being changed over. Either will do.
  return parts.some(([name, theirs]) => name === "v1" && same(theirs, ours));
}

function fromSquare({ header, body, secret, address }: Knock) {
  const ours = createHmac("sha256", secret)
    .update(address)
    .update(body)
    .digest("base64");
  return same(header("x-square-hmacsha256-signature") ?? "", ours);
}

async function fromPlaid({ header, body, key, now }: Knock) {
  const [head, claims, signature, ...more] = (
    header("plaid-verification") ?? ""
  ).split(".");
  if (!head || !claims || !signature || more.length) return false;
  try {
    const read = (part: string) =>
      JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
        string,
        unknown
      >;
    const { alg, kid } = read(head);
    // Whoever writes the token must not get to choose how it is checked.
    if (alg !== "ES256" || typeof kid !== "string") return false;
    const jwk = await key(kid);
    if (!jwk) return false;
    const signed = verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      {
        key: createPublicKey({ key: jwk, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(signature, "base64url"),
    );
    if (!signed) return false;
    const { iat, request_body_sha256: hash } = read(claims);
    return (
      typeof iat === "number" &&
      Math.abs(now / 1000 - iat) <= FIVE_MINUTES &&
      typeof hash === "string" &&
      same(hash, createHash("sha256").update(body).digest("hex"))
    );
  } catch {
    return false;
  }
}

const squareBell = (events: string): Bell => ({
  secret: {
    label: "Signature key",
    hint: "Square shows it on the subscription’s page once you have saved it.",
  },
  steps: [
    "In Square’s Developer Dashboard, open your application, then Webhooks, then Subscriptions.",
    `Add a subscription with the address above and pick ${events}.`,
    "Copy its signature key and paste it here.",
  ],
  real: fromSquare,
});
export const BELLS: Record<string, Bell> = {
  stripe: {
    secret: {
      label: "Signing secret",
      hint: "It starts with whsec_ and is on the page of the endpoint you made.",
    },
    steps: [
      "In Stripe, open Developers, then Webhooks, and add an endpoint with the address above.",
      "Pick these events: charge.succeeded, charge.updated, charge.refunded, payout.paid and balance.available.",
      "Copy its signing secret and paste it here.",
    ],
    real: fromStripe,
  },
  square: squareBell(
    "payment.created, payment.updated, refund.created and refund.updated",
  ),
  "square-payouts": squareBell("payout.sent, payout.paid and payout.failed"),
  plaid: { secret: null, steps: [], real: fromPlaid },
};

/* ------------------------------- the door ----------------------------- */

export const addressOf = (origin: string, door: string) =>
  `${origin}/api/hooks/${door}`;

/** Makes a connection an address of its own, or gives back the one it has.
 *  For Plaid that is all there is to do: it is told where to call. */
export async function hangBell(id: string, origin: string, wire: Wire) {
  const connection = await getConnection(id);
  if (!connection) throw new Error("That connection is no longer here.");
  const bell = BELLS[connection.feed];
  if (!bell) throw new Error(`${connection.label} has no way to tell Tend.`);
  const { rows } = await pool.query<{ door: string }>(
    "UPDATE tend_connections SET door=coalesce(door,$2) WHERE id=$1 RETURNING door",
    [id, randomBytes(24).toString("base64url")],
  );
  if (!rows[0]) throw new Error("That connection is no longer here.");
  const address = addressOf(origin, rows[0].door);
  if (!bell.secret)
    try {
      await aboutWebhooks(await credentialOf(id), wire, address);
    } catch (e) {
      // It does not know to ring, so nothing here may say that it will.
      await pool.query(
        "UPDATE tend_connections SET door=NULL,heard_at=NULL WHERE id=$1",
        [id],
      );
      throw e;
    }
  return address;
}

export async function keepBellSecret(id: string, secret: string) {
  if (!(await getConnection(id)))
    throw new Error("That connection is no longer here.");
  const { rowCount } = await pool.query(
    "UPDATE tend_connections SET door_sealed=$2,heard_at=NULL WHERE id=$1 AND door IS NOT NULL",
    [id, seal({ secret })],
  );
  if (!rowCount) throw new Error("Make its address first.");
}

/** Back to only asking. The address stops working at once. */
export async function takeBellDown(id: string, wire: Wire) {
  const connection = await getConnection(id);
  if (!connection) throw new Error("That connection is no longer here.");
  await pool.query(
    "UPDATE tend_connections SET door=NULL,door_sealed=NULL,rung_at=NULL,heard_at=NULL WHERE id=$1",
    [id],
  );
  // Told to stop calling, which is only polite: nothing answers there now.
  if (connection.feed === "plaid")
    await aboutWebhooks(await credentialOf(id), wire, null).catch(() => {});
}

/* ----------------------------- somebody rings ------------------------- */

/** Plaid's keys, by id. They are used for days, and one that does not exist
 *  is remembered too, so nobody can have us ask for it over and over. */
const keys = new Map<string, { key: JsonWebKey | null; until: number }>();
async function plaidKey(
  id: string,
  credential: Credential,
  wire: Wire,
  now: number,
) {
  const known = keys.get(id);
  if (known && known.until > now) return known.key;
  const key = (await webhookKey(credential, wire, id).catch(
    () => null,
  )) as JsonWebKey | null;
  if (keys.size > 200) keys.clear();
  keys.set(id, { key, until: now + (key ? 3_600_000 : 60_000) });
  return key;
}

/**
 * Answers the door. Says whether it was really them; if it was, a note is
 * left for the clock, which goes and looks within seconds.
 *
 * Nothing is fetched while they wait. Providers give up on a slow answer
 * and call again, and a note in the database is still there if this process
 * is not.
 */
export async function ring(
  door: string,
  knock: Pick<Knock, "header" | "body">,
  origin: string,
  wire: Wire,
  now = Date.now(),
): Promise<"nobody" | "refused" | "heard"> {
  if (!/^[\w-]{32}$/.test(door)) return "nobody";
  const { rows } = await pool.query<{
    id: string;
    feed: string;
    workspace_id: string;
    door_sealed: string | null;
  }>(
    "SELECT id,feed,workspace_id,door_sealed FROM tend_connections WHERE door=$1",
    [door],
  );
  const at = rows[0],
    bell = at && BELLS[at.feed];
  if (!at || !bell) return "nobody";
  // Before the secret has been pasted there is no telling who is ringing.
  if (bell.secret && !at.door_sealed) return "refused";
  const really = await bell.real({
    ...knock,
    address: addressOf(origin, door),
    secret: at.door_sealed ? unseal(at.door_sealed).secret : "",
    key: (id) =>
      requestScope.run(
        { id: at.workspace_id, userId: "test", sample: false },
        async () => plaidKey(id, await credentialOf(at.id), wire, now),
      ),
    now,
  });
  if (!really) return "refused";
  await pool.query(
    "UPDATE tend_connections SET rung_at=now(),heard_at=now() WHERE id=$1",
    [at.id],
  );
  return "heard";
}
