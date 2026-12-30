export const appPort = Number(process.env.PORT ?? 4317);
export const publicMode = process.env.TEND_PUBLIC === "true";
export const appOrigin =
  process.env.APP_ORIGIN ?? `http://127.0.0.1:${appPort}`;
/** Where the outside world can reach this, for accounts that call when
 *  something happens. A copy on somebody's own computer has no such place
 *  and asks on the hour instead, unless they have opened a tunnel to it. */
export const hookOrigin: string | null =
  (process.env.TEND_HOOK_ORIGIN || (publicMode ? appOrigin : "")).replace(
    /\/+$/,
    "",
  ) || null;
/** The header the host writes a visitor's own address in, replacing whatever
 *  the visitor sent. Without it everybody looks like one person, and a few of
 *  them signing in would shut out the rest. */
export const visitorHeader = (
  process.env.TEND_VISITOR_HEADER || "x-forwarded-for"
).toLowerCase();
export const trustedOrigins = [
  appOrigin,
  ...(!publicMode
    ? [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        `http://localhost:${appPort}`,
        ...(process.env.TEND_WORKSPACE_ID ? ["http://127.0.0.1:5174"] : []),
      ]
    : []),
];
if (
  publicMode &&
  (!appOrigin.startsWith("https://") ||
    !process.env.BETTER_AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET.length < 32 ||
    process.env.TEND_WORKSPACE_ID)
)
  throw new Error(
    "Public mode requires HTTPS APP_ORIGIN, a strong BETTER_AUTH_SECRET, and no test workspace override.",
  );
if (
  publicMode &&
  (!process.env.TEND_VISITOR_HEADER || !process.env.TEND_CONTACT)
)
  throw new Error(
    "Public mode requires TEND_VISITOR_HEADER, the header your host puts a visitor's address in (fly-client-ip, cf-connecting-ip), and TEND_CONTACT, the email address on the privacy page.",
  );
