import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
// A deliberately configured project key wins over an inherited shell key.
// Isolated test workspaces use only their explicit environment.
if (!process.env.TEND_WORKSPACE_ID && existsSync(".env")) {
  const local = parseEnv(readFileSync(".env", "utf8"));
  for (const name of [
    "DATABASE_URL",
    "PORT",
    "OPENAI_API_KEY",
    "TEND_MODEL_LIGHT",
    "TEND_MODEL_WORK",
    "TEND_MODEL_DEEP",
    "BETTER_AUTH_SECRET",
    "APP_ORIGIN",
    "TEND_PUBLIC",
    "TEND_DAILY_RUN_LIMIT",
    "TEND_HOOK_ORIGIN",
    "COMPOSIO_API_KEY",
    "TEND_VISITOR_HEADER",
    "TEND_CONTACT",
    "RESEND_API_KEY",
    "TEND_MAIL_FROM",
  ])
    if (name in local) process.env[name] = local[name];
}
// Offline mode is for confidential workbooks: no model provider can be
// reached, whatever a .env file or the shell says, and nothing listens
// beyond this computer.
if (process.env.TEND_OFFLINE === "1") {
  for (const name of [
    "OPENAI_API_KEY",
    "COMPOSIO_API_KEY",
    "RESEND_API_KEY",
    "TEND_HOOK_ORIGIN",
    "OPENAI_BASE_URL",
    "TEND_MODEL_LIGHT",
    "TEND_MODEL_WORK",
    "TEND_MODEL_DEEP",
    "ANTHROPIC_API_KEY",
  ])
    delete process.env[name];
  process.env.TEND_PUBLIC = "false";
  console.log("Tend offline: no model provider, local only.");
}
await import("../server/index.ts");
