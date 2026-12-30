import { jwt } from "better-auth/plugins/jwt";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { anonymous } from "better-auth/plugins/anonymous";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { requestScope } from "./context.js";
import type { Request, Response, NextFunction } from "express";
import { deleteWorkspace, pool, loadUserMemory } from "./store.js";
import { forgetPerson, standingIn } from "./members.js";
import { refusal } from "./rights.js";
import { ownAgents } from "./own-agents.js";
import { forgetLinks } from "./outside/links.js";
import { canSend, sendReset } from "./mail.js";
import {
  appOrigin,
  publicMode,
  trustedOrigins,
  visitorHeader,
} from "./config.js";

function secret() {
  if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET;
  mkdirSync(".data", { recursive: true });
  const path = ".data/auth-secret";
  if (!existsSync(path))
    writeFileSync(path, randomBytes(48).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  return readFileSync(path, "utf8");
}
/**
 * The sign-in library counts with the times it reads back, and Postgres hands
 * large numbers over as text. Added to as text, a minute's wait became one of
 * five million years. It gets a pool of its own, so that nothing else that
 * reads them is changed.
 */
const accounts = new pg.Pool({
  connectionString: pool.options.connectionString,
  max: 2,
  connectionTimeoutMillis: 5000,
  allowExitOnIdle: true,
  types: {
    getTypeParser: ((oid: number, format?: "text") =>
      oid === pg.types.builtins.INT8
        ? Number
        : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
  },
});
export const auth = betterAuth({
  disabledPaths: ["/token"],
  appName: "Tend",
  baseURL: appOrigin,
  secret: secret(),
  database: accounts,
  trustedOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    // A reset signs every other session out and the link lasts 30 minutes.
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 60 * 30,
    // Emailed if Tend can send any. If not, on somebody's own computer the
    // link is printed in the API terminal, and online there is no reset.
    ...(publicMode && !canSend()
      ? {}
      : {
          sendResetPassword: async ({ user, url }) => {
            // Not waited for: how long the answer took would say whether
            // there is an account.
            if (canSend())
              return void sendReset(user, url).catch((e: Error) =>
                console.error(`A password reset was not sent. ${e.message}`),
              );
            const [name, domain] = user.email.split("@");
            console.log(
              `\n[Tend] Password reset for ${name.slice(0, 2)}…@${domain}. Open within 30 minutes:\n${url}\n`,
            );
          },
        }),
  },
  user: {
    deleteUser: {
      enabled: true,
      // What is in the workspace goes first. If any of it could not be
      // removed the account stays, so nobody is told it is all gone while
      // some of it is still here and they can no longer sign in to see it.
      beforeDelete: async (user) => {
        await deleteWorkspace("ws-" + user.id);
        await forgetPerson(user.id);
        await pool.query("DELETE FROM tend_user_memory WHERE user_id=$1", [
          user.id,
        ]);
        await pool.query("DELETE FROM tend_user_agents WHERE user_id=$1", [
          user.id,
        ]);
        await forgetLinks(user.id);
        await pool.query("DELETE FROM tend_access WHERE user_id=$1", [user.id]);
      },
    },
  },
  hooks: {
    // The library takes a sign-in less than a day old in place of a password.
    // That is enough for most things and not for the one that deletes them
    // all: a form sent empty would do it.
    before: createAuthMiddleware(async (ctx) => {
      if (
        ctx.path === "/oauth2/register" &&
        ctx.body?.token_endpoint_auth_method !== "none"
      )
        throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata" });
      if (ctx.path !== "/delete-user") return;
      const password: unknown = ctx.body?.password;
      if (typeof password !== "string" || !password.trim())
        throw new APIError("BAD_REQUEST", {
          message: "Type your password to delete your account.",
        });
    }),
  },
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
  rateLimit: { enabled: true, window: 60, max: 30, storage: "database" },
  advanced: {
    useSecureCookies: publicMode,
    ipAddress: { ipAddressHeaders: [visitorHeader] },
  },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: appOrigin + "/mcp",
      loginPage: "/sign-in",
      consentPage: "/connect",
      scopes: ["tend:read", "tend:suggest", "offline_access"],
      grantTypes: ["authorization_code", "refresh_token"],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationRequirePKCE: true,
      clientRegistrationDefaultApplicationType: "infer",
      // An app that asks twice at once, or misses an answer, is not signed
      // out for it. What it holds stops working the moment it is let go,
      // because that is looked up every time, so an hour is not too long.
      refreshTokenReuseInterval: 30,
      accessTokenExpiresIn: 3600,
      postLogin: {
        page: "/sign-in",
        shouldRedirect: ({ user }) => {
          if ("isAnonymous" in user && user.isAnonymous)
            throw new APIError("FORBIDDEN");
          return false;
        },
        consentReferenceId: ({ user }) => {
          if (!user || ("isAnonymous" in user && user.isAnonymous))
            throw new APIError("FORBIDDEN");
          return undefined;
        },
      },
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    anonymous({
      generateName: () => "Sample explorer",
      disableDeleteAnonymousUser: true,
    }),
  ],
  telemetry: { enabled: false },
});
export { toNodeHandler };
export async function migrateAuth() {
  const migration = await getMigrations(auth.options);
  await migration.runMigrations();
}
export async function sessionFor(req: Request) {
  return auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
}
export async function requireWorkspace(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (process.env.TEND_WORKSPACE_ID && !publicMode)
    return requestScope.run(
      {
        id: process.env.TEND_WORKSPACE_ID,
        userId: "test",
        name: "Test owner",
        role: "owner",
        sample: false,
        memoryUser: `test@${process.env.TEND_WORKSPACE_ID}`,
        you: await loadUserMemory(`test@${process.env.TEND_WORKSPACE_ID}`),
        agents: await ownAgents(
          `test@${process.env.TEND_WORKSPACE_ID}`,
          process.env.TEND_WORKSPACE_ID,
        ),
      },
      next,
    );
  const session = await sessionFor(req);
  if (!session)
    return res.status(401).json({
      error: "Open a sample or sign in to your private workspace.",
      code: "SIGN_IN_REQUIRED",
    });
  const sample = !!session.user.isAnonymous;
  const workspace = "ws-" + session.user.id;
  await pool.query(
    "INSERT INTO tend_access(user_id,workspace_id,sample) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET sample=$3",
    [session.user.id, workspace, sample],
  );
  if (
    sample &&
    (req.path.startsWith("/import/") || req.path === "/workbook/create")
  )
    return res.status(403).json({
      error:
        "Sign in to a private account before creating a workbook or uploading your own files. The sample only uses fictional records.",
      code: "PRIVATE_WORKSPACE_REQUIRED",
    });
  // Which workspace this is about. A plain link cannot carry a header, so
  // it says so in its address. Nothing said is their own.
  const asked = req.get("x-tend-workspace") || req.query.workspace;
  const elsewhere =
    typeof asked === "string" && asked && asked !== workspace ? asked : null;
  const standing =
    elsewhere && !sample ? await standingIn(session.user.id, elsewhere) : null;
  // The same answer whether it is not theirs, not any more, or not at all.
  if (elsewhere && !standing)
    return res.status(403).json({
      error: "You’re not in that workspace any more.",
      code: "NOT_SHARED",
    });
  if (standing) {
    const no = refusal(req.method, req.path, standing.role, standing.money);
    if (no) return res.status(403).json({ error: no, code: "NOT_ALLOWED" });
  }
  // Moving about and typing ask often, and are about neither.
  const often = req.path.startsWith("/live");
  return requestScope.run(
    {
      id: elsewhere ?? workspace,
      userId: session.user.id,
      name: session.user.name,
      role: standing?.role ?? "owner",
      money: standing?.money ?? true,
      ...(standing ? { ownerName: standing.owner?.trim() || "The owner" } : {}),
      sample,
      you: often ? [] : await loadUserMemory(session.user.id),
      agents: often
        ? []
        : await ownAgents(session.user.id, elsewhere ?? workspace),
    },
    next,
  );
}
