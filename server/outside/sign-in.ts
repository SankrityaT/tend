import type { Request, Response } from "express";
import { createLocalJWKSet, jwtVerify, errors } from "jose";
import { auth } from "../auth.js";
import { appOrigin } from "../config.js";
import { pool } from "../store.js";

const resource = appOrigin + "/mcp";
const grants = `SELECT g."clientId", coalesce(c.name, g."clientId") AS "clientName", g.scopes, c."redirectUris"
  FROM "oauthConsent" g JOIN "oauthClient" c USING ("clientId")
  JOIN "user" u ON u.id=g."userId"
  WHERE g."userId"=$1 AND c.disabled IS NOT TRUE AND u."isAnonymous" IS NOT TRUE`;

/** An AI that signed in, for whom, and what they let it do. */
export type SignedIn = App & {
  userId: string;
  /** It lives on servers of its own, and not on somebody's computer. */
  hosted: boolean;
};
type App = { clientId: string; clientName: string; scopes: string[] };

/**
 * Where every address it may be sent back to is https and somewhere else. What
 * it is given on signing in goes there and nowhere else, so nothing running on
 * their computer has it.
 */
export const isHosted = (uris: unknown) =>
  Array.isArray(uris) &&
  uris.length > 0 &&
  uris.every((uri) => {
    const at = URL.canParse(String(uri)) ? new URL(String(uri)) : null;
    return (
      at?.protocol === "https:" &&
      !/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[.*\])$/i.test(
        at.hostname,
      )
    );
  });

let keys: ReturnType<typeof createLocalJWKSet> | undefined;
let renewAt = 0;

/** Who a request that signed in is from, or null. The token is checked, and
 *  that they have not let it go since. */
export async function verifyOutside(req: Request): Promise<SignedIn | null> {
  const token = /^Bearer ([^ ]+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return null;
  if (!keys || Date.now() >= renewAt) {
    keys = createLocalJWKSet(await auth.api.getJwks());
    renewAt = Date.now() + 60_000;
  }
  try {
    const { payload: p, protectedHeader } = await jwtVerify(token, keys, {
      issuer: appOrigin + "/api/auth",
      audience: resource,
      requiredClaims: ["exp", "iat", "sub", "azp", "scope"],
      algorithms: ["EdDSA"],
    });
    if (
      protectedHeader.typ !== "at+jwt" ||
      p.cnf ||
      typeof p.sub !== "string" ||
      typeof p.azp !== "string" ||
      p.azp !== p.client_id ||
      typeof p.scope !== "string"
    )
      return null;
    const scopes = p.scope.split(" ");
    const { rows } = await pool.query<App & { redirectUris: unknown }>(
      // Let go and connected again, what it was given before stays let go.
      grants +
        ` AND g."clientId"=$2 AND g.scopes @> $3::jsonb AND date_trunc('second',g."createdAt")<=to_timestamp($4)`,
      [p.sub, p.azp, JSON.stringify(scopes), p.iat],
    );
    if (!rows.length) return null;
    const { redirectUris, ...app } = rows[0];
    return { ...app, userId: p.sub, scopes, hosted: isHosted(redirectUris) };
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
}

/** Says where to sign in, which is how an AI that has not finds out. */
export function challenge(res: Response) {
  res.setHeader(
    "WWW-Authenticate",
    `Bearer resource_metadata="${appOrigin}/.well-known/oauth-protected-resource/mcp", scope="tend:read tend:suggest"`,
  );
}

export async function connectedApps(userId: string) {
  const { rows } = await pool.query<App>(grants, [userId]);
  return rows.map(({ clientId, clientName, scopes }) => ({
    clientId,
    clientName,
    scopes,
  }));
}

export async function disconnectApp(userId: string, clientId: string) {
  await pool.query(
    `WITH revoked AS (
    DELETE FROM "oauthRefreshToken" WHERE "userId"=$1 AND "clientId"=$2
  ) DELETE FROM "oauthConsent" WHERE "userId"=$1 AND "clientId"=$2`,
    [userId, clientId],
  );
}
