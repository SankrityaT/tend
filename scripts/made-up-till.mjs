/**
 * For checks only: a Square account that does not exist, with one more
 * payment every time it is asked. Loaded in front of the API server by
 * whoever runs a check, and never by Tend itself:
 *
 *   NODE_OPTIONS="--import ./scripts/made-up-till.mjs" node scripts/server.mjs
 *
 * Nothing that is meant for Square leaves this computer while it is on.
 */
const real = globalThis.fetch;
let asked = 0;
const answer = (body) =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
const payment = (_, n) => {
  const at = `2026-12-${String(1 + (n % 27)).padStart(2, "0")}T10:30:00.000Z`;
  return {
    id: `made_up_${n + 1}`,
    created_at: at,
    updated_at: at,
    total_money: { amount: 450 + n * 125, currency: "GBP" },
    status: "COMPLETED",
    source_type: "CARD",
    location_id: "L1",
  };
};
globalThis.fetch = async (url, init) => {
  const { hostname, pathname } = new URL(
    url instanceof Request ? url.url : url,
  );
  if (!/(^|\.)squareup(sandbox)?\.com$/.test(hostname)) return real(url, init);
  if (pathname.endsWith("/locations"))
    return answer({
      locations: [
        {
          id: "L1",
          name: "Harbour till",
          currency: "GBP",
          status: "ACTIVE",
          timezone: "Europe/London",
        },
      ],
    });
  if (pathname.endsWith("/payments"))
    return answer({ payments: Array.from({ length: ++asked + 2 }, payment) });
  return answer({});
};
