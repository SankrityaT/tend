import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import pg from "pg";
import { decode, encode } from "../server/calculation.js";
import { isHosted } from "../server/outside/sign-in.js";
import { areaOf } from "../server/outside/tools.js";
import { pool } from "../server/store.js";

/**
 * Tend from somebody's own AI, over HTTP: a real server, real accounts and
 * the official MCP client. The figures expected here are worked out by hand
 * from the rows below and not by the code under test.
 */
const PORT = "4391",
  origin = `http://127.0.0.1:${PORT}`;
type Someone = { id: string; name: string; cookie: string };
let server: ChildProcess, db: pg.Client;
const made: string[] = [];

const call = async (
  who: Someone | null,
  path: string,
  body?: unknown,
  workspace?: string,
) => {
  const answer = await fetch(`${origin}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Cookie: who?.cookie ?? "",
      Origin: origin,
      "X-Tend-Client": "local-ui",
      "Content-Type": "application/json",
      ...(workspace ? { "X-Tend-Workspace": workspace } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: answer.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await answer.json().catch(() => null)) as any,
  };
};
async function someone(name: string, sample = false): Promise<Someone> {
  const answer = await fetch(
    `${origin}/api/auth/sign-${sample ? "in/anonymous" : "up/email"}`,
    {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(
        sample
          ? {}
          : {
              name,
              email: `qa-${randomUUID()}@example.invalid`,
              password: `${randomUUID()}-test`,
            },
      ),
    },
  );
  // Only so many can sign up at once, and another test may be doing it too.
  if (answer.status === 429) {
    await delay(2500);
    return someone(name, sample);
  }
  assert.equal(answer.status, 200, await answer.clone().text());
  const { user } = (await answer.json()) as { user: { id: string } };
  made.push(user.id);
  const cookie = answer.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  const one = { id: user.id, name, cookie };
  assert.equal((await call(one, "/state")).status, 200);
  return one;
}
/** A workbook of three sheets, whose sums anybody can check. */
const ORDERS = [
  ["Date", "Who", "Amount", "Paid", "With tax"],
  ["2026-11-03", "Whitmore Hotel", "480", "Yes", "=C2*1.1"],
  ["2026-11-19", "Quay Street Deli", "75", "No", "=C3*1.1"],
  ["2026-12-02", "Whitmore Hotel", "120", "No", "=C4*1.1"],
  ["2026-12-09", "The Old Mill", "96.5", "No", "=C5*1.1"],
];
const COSTS = [
  ["What", "Cost"],
  ["Milk", "264"],
  ["Rent", "1800"],
  // It leaves the rent out.
  ["Total", "=SUM(B2:B2)"],
];
async function books(who: Someone, workspace?: string) {
  const { revision } = (await call(who, "/state", undefined, workspace)).body;
  const answer = await call(
    who,
    "/workbook/create",
    { revision, name: "Café books" },
    workspace,
  );
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const m = decode(answer.body.importedWorkbook);
  m.renameSheet(0, "Orders");
  m.newSheet();
  m.renameSheet(1, "Running costs");
  for (const [sheet, rows] of [ORDERS, COSTS].entries())
    rows.forEach((row, r) =>
      row.forEach((text, c) => m.setUserInput(sheet, r + 1, c + 1, text)),
    );
  m.evaluate();
  const saved = await call(
    who,
    "/workbook/save",
    {
      revision: answer.body.revision,
      bytes: encode(m),
      independent: true,
      edits: answer.body.edits,
    },
    workspace,
  );
  m.free();
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}
async function inCell(who: Someone, sheet: number, row: number, col: number) {
  const m = decode((await call(who, "/state")).body.importedWorkbook);
  try {
    return m.getFormattedCellValue(sheet, row, col);
  } finally {
    m.free();
  }
}
async function keyFor(who: Someone, name = "Claude", workspace?: string) {
  const { status, body } = await call(who, "/outside", { name }, workspace);
  assert.equal(status, 200, JSON.stringify(body));
  return { key: body.key as string, id: body.links[0].id as string };
}
async function connect(key: string, older = false, cards = false) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      ...(older ? {} : { versionNegotiation: { mode: "auto" as const } }),
      capabilities: cards
        ? {
            extensions: {
              "io.modelcontextprotocol/ui": {
                mimeTypes: ["text/html;profile=mcp-app"],
              },
            },
          }
        : {},
    },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  );
  return {
    client,
    names: async () =>
      (await client.listTools()).tools.map((one) => one.name).sort(),
    /** What it says, or throws what went wrong. */
    async ask(name: string, args: Record<string, unknown> = {}) {
      const said = await client.callTool({ name, arguments: args });
      const text = (said.content as { text: string }[])[0].text;
      if (said.isError) throw new Error(text);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return JSON.parse(text) as any;
    },
  };
}

/** Signs an AI in as somebody, the way a browser would take them through it. */
async function signIn(
  who: Someone,
  name: string,
  back: string,
): Promise<string> {
  const issuer = `${origin}/api/auth`,
    json = { Origin: origin, "Content-Type": "application/json" };
  const registered = await fetch(`${issuer}/oauth2/register`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [back],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      scope: "tend:read tend:suggest",
    }),
  });
  // Only a few are taken in a minute, and other tests register some too.
  if (registered.status === 429) {
    await delay(5000);
    return signIn(who, name, back);
  }
  const client = (await registered.json()) as { client_id: string };
  clients.push(client.client_id);
  const verifier = randomBytes(48).toString("base64url");
  const asked = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: back,
    scope: "tend:read tend:suggest",
    resource: `${origin}/mcp`,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const page = (await (
    await fetch(`${issuer}/oauth2/authorize?${asked}`, {
      headers: { Cookie: who.cookie, Accept: "text/html" },
      redirect: "manual",
    })
  ).json()) as { url: string };
  const said = (await (
    await fetch(`${issuer}/oauth2/consent`, {
      method: "POST",
      headers: { ...json, Cookie: who.cookie },
      body: JSON.stringify({
        accept: true,
        oauth_query: new URL(page.url, origin).search.slice(1),
      }),
    })
  ).json()) as { url: string };
  const tokens = (await (
    await fetch(`${issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        client_id: client.client_id,
        resource: `${origin}/mcp`,
        grant_type: "authorization_code",
        code: new URL(said.url).searchParams.get("code")!,
        code_verifier: verifier,
        redirect_uri: back,
      }),
    })
  ).json()) as { access_token: string };
  assert.ok(tokens.access_token, JSON.stringify(tokens));
  return tokens.access_token;
}
const clients: string[] = [];

let ana: Someone, ben: Someone;
before(async () => {
  db = new pg.Client({
    connectionString:
      process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
  });
  await db.connect();
  let said = "";
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: {
      ...process.env,
      PORT,
      APP_ORIGIN: origin,
      TEND_WORKSPACE_ID: "",
      TEND_PUBLIC: "false",
      OPENAI_API_KEY: "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  server.stderr!.on("data", (b) => (said += String(b).slice(0, 2000)));
  for (let n = 0; ; n++) {
    if (server.exitCode !== null || n > 300)
      throw new Error("It did not start: " + said);
    if (await fetch(`${origin}/api/health`).catch(() => null)) break;
    await delay(100);
  }
  ana = await someone("Ana Fictional");
  ben = await someone("Ben Fictional");
  await books(ana);
});
after(async () => {
  if (server && server.exitCode === null) {
    const stopped = new Promise((r) => server.once("exit", r));
    server.kill("SIGKILL");
    await stopped;
  }
  for (const id of made) {
    await db.query("DELETE FROM tend_workspaces WHERE id=$1", [`ws-${id}`]);
    await db.query("DELETE FROM tend_outside WHERE user_id=$1", [id]);
    await db.query("DELETE FROM tend_access WHERE user_id=$1", [id]);
    await db.query('DELETE FROM "user" WHERE id=$1', [id]);
  }
  await db.query('DELETE FROM "oauthClient" WHERE "clientId"=ANY($1)', [
    clients,
  ]);
  await db.end();
  await pool.end();
});

test("an AI finds its way round and gets the right numbers, in either protocol", async () => {
  const { key } = await keyFor(ana);
  for (const older of [false, true]) {
    const { client, ask, names } = await connect(key, older);
    assert.match(client.getInstructions() ?? "", /look_around first/);
    assert.ok((await names()).includes("total_up"));
    const around = await ask("look_around");
    assert.equal(around.workbook.name, "Café books");
    assert.deepEqual(
      around.workbook.sheets.map((one: { sheet: string }) => one.sheet),
      ["Orders", "Running costs"],
    );
    assert.deepEqual(around.workbook.sheets[0].headings.slice(0, 3), [
      "Date",
      "Who",
      "Amount",
    ]);
    assert.equal(around.you_may.suggest_changes, true);
    assert.equal(around.you_may.change_anything_yourself, false);

    // 75 + 120 + 96.50, which is what hasn't been paid.
    const owed = await ask("total_up", {
      sheet: "Orders",
      where: [{ column: "Paid", op: "=", value: "No" }],
      measures: [{ column: "Amount", fn: "sum" }],
    });
    assert.equal(owed.result.totals["sum of Amount"], 291.5);
    // 480 + 120, and one order each from the others.
    const each = await ask("total_up", {
      sheet: "Orders",
      group_by: "Who",
      measures: [{ column: "Amount", fn: "sum" }],
    });
    assert.deepEqual(
      each.result.groups.map((one: Record<string, unknown>) => [
        one.Who,
        one["sum of Amount"],
        one.rows,
      ]),
      [
        ["Whitmore Hotel", 600, 2],
        ["The Old Mill", 96.5, 1],
        ["Quay Street Deli", 75, 1],
      ],
    );
    const cells = await ask("read_cells", { range: "orders!A2:C2" });
    assert.deepEqual(
      cells.cells.map((one: { value: string }) => one.value),
      ["2026-11-03", "Whitmore Hotel", "480"],
    );
    const wrong = await ask("check_for_mistakes");
    assert.ok(
      wrong.findings.some((one: { cell: string }) => one.cell.endsWith("!B4")),
      JSON.stringify(wrong.findings),
    );
    const why = await ask("explain_cell", { cell: "Running costs!B4" });
    assert.ok(JSON.stringify(why).includes("264"));
    await client.close();
  }
});

test("what it can't do, it is told in words it can act on", async () => {
  const { ask, client } = await connect((await keyFor(ana)).key);
  await assert.rejects(
    ask("read_cells", { range: "Sales!A1:B2" }),
    /no sheet called Sales. The sheets are: Orders, Running costs/,
  );
  await assert.rejects(
    ask("read_cells", { range: "A1:B2" }),
    /Say which sheet/,
  );
  await assert.rejects(
    ask("read_cells", { range: "Orders!A1:Z900" }),
    /at most 400 cells/,
  );
  await assert.rejects(
    ask("total_up", { sheet: "Orders", group_by: "Customer" }),
    /No column called Customer/,
  );
  await assert.rejects(
    ask("suggest_rows", {
      sheet: "Orders",
      rows: [{ Customer: "x" }],
      title: "A row",
      why: "They asked for it.",
    }),
    /Its columns are: Date, Who, Amount, Paid, With tax/,
  );
  // It would go under the total and not be in it.
  await assert.rejects(
    ask("suggest_rows", {
      sheet: "Running costs",
      rows: [{ What: "Cups", Cost: "40" }],
      title: "Cups",
      why: "They bought cups.",
    }),
    /looks like a total/,
  );
  await assert.rejects(
    ask("suggest_changes", {
      title: "Break it",
      why: "To see what happens.",
      changes: [{ cell: "Orders!C2", content: "=1+nonsense(" }],
    }),
  );
  await client.close();
});

test("a suggestion changes nothing until a person says yes to it", async () => {
  const { key, id: link } = await keyFor(ana, "Claude");
  const { ask, client } = await connect(key);
  const made = await ask("suggest_rows", {
    sheet: "Orders",
    rows: [
      {
        Date: "2026-12-28",
        Who: "Harbour Rowing Club",
        Amount: "50",
        Paid: "No",
      },
    ],
    title: "Add the rowing club’s order",
    why: "You said the rowing club ordered for 50.",
  });
  assert.equal(made.status, "waiting");
  assert.match(made.what_that_means, /Nothing has changed yet/);
  assert.deepEqual(
    made.changes.map((one: { cell: string; before: string; after: string }) => [
      one.cell,
      one.before,
      one.after,
    ]),
    [
      ["Orders!A6", "", "2026-12-28"],
      ["Orders!B6", "", "Harbour Rowing Club"],
      ["Orders!C6", "", "50"],
      ["Orders!D6", "", "No"],
      // Carried down from the row above: 50 and a tenth.
      ["Orders!E6", "", "55"],
    ],
  );
  assert.equal(await inCell(ana, 0, 6, 2), "");

  // It is in front of the person, under the name of the AI that made it.
  const state = (await call(ana, "/state")).body;
  const waiting = (await call(ana, "/proposals")).body.find(
    (one: { id: string }) => one.id === made.id,
  );
  assert.equal(waiting.status, "pending");
  const agent = state.agents.find(
    (one: { id: string }) => one.id === waiting.agent_id,
  );
  assert.equal(agent.name, "Claude");
  assert.match(
    state.activity[0].action,
    /Claude suggested “Add the rowing club’s order”/,
  );
  assert.equal(
    (await call(ana, "/outside")).body.links.find(
      (one: { id: string }) => one.id === link,
    ).suggested,
    1,
  );

  // Nothing it can call says yes.
  for (const name of await client.listTools().then((l) => l.tools))
    assert.doesNotMatch(name.name, /approve|decide|accept|yes/);
  const said = await call(ana, `/proposals/${made.id}/decision`, {
    revision: state.revision,
    approve: true,
  });
  assert.equal(said.status, 200, JSON.stringify(said.body));
  assert.equal(await inCell(ana, 0, 6, 2), "Harbour Rowing Club");
  assert.equal(await inCell(ana, 0, 6, 5), "55");
  assert.equal((await ask("suggestion_status", { id: made.id })).status, "yes");
  await assert.rejects(
    ask("take_back_suggestion", { id: made.id }),
    /too late/,
  );
  await client.close();
});

test("one that is out of date, declined or taken back says so", async () => {
  const { ask, client } = await connect((await keyFor(ana, "Cursor")).key);
  const suggest = (cell: string, content: string) =>
    ask("suggest_changes", {
      title: "Put it right",
      why: "The total leaves the rent out.",
      changes: [{ cell, content }],
      because_of: ["Running costs!B2:B3"],
    });
  const status = async (id: string) =>
    (await ask("suggestion_status", { id })).status;
  const first = await suggest("Running costs!B4", "=SUM(B2:B3)");
  // 264 and 1,800, where it said 264.
  assert.deepEqual(
    [first.changes[0].before, first.changes[0].after].map((one) =>
      one.replace(/,/g, ""),
    ),
    ["264", "2064"],
  );
  assert.equal(
    (await ask("take_back_suggestion", { id: first.id })).status,
    "taken_back",
  );
  assert.equal(await status(first.id), "taken_back");

  const second = await suggest("Running costs!B4", "=SUM(B2:B3)");
  let { revision } = (await call(ana, "/state")).body;
  await call(ana, `/proposals/${second.id}/decision`, {
    revision,
    approve: false,
  });
  assert.equal(await status(second.id), "no");
  assert.equal(await inCell(ana, 1, 4, 2), "264");

  const third = await suggest("Running costs!B4", "=SUM(B2:B3)");
  const state = (await call(ana, "/state")).body;
  ({ revision } = state);
  const m = decode(state.importedWorkbook);
  m.setUserInput(1, 4, 2, "9");
  const saved = await call(ana, "/workbook/save", {
    revision,
    bytes: encode(m),
    independent: true,
    edits: state.edits,
  });
  m.free();
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await status(third.id), "out_of_date");
  await client.close();
});

test("a key opens one person's books, for as long as they want it to", async () => {
  const ask = (headers: Record<string, string>) =>
    fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    }).then((r) => r.status);
  const { key, id } = await keyFor(ana, "ChatGPT");
  const bearer = { Authorization: `Bearer ${key}` };
  assert.equal(await ask(bearer), 200);
  assert.equal(await ask({}), 401);
  assert.equal(await ask({ Authorization: "Bearer tend_nonsense" }), 401);
  // Being signed in to Tend is not a key, and a page elsewhere is nobody.
  assert.equal(await ask({ Cookie: ana.cookie }), 401);
  assert.equal(
    await ask({ ...bearer, Origin: "https://elsewhere.example" }),
    403,
  );
  // It opens this and nothing else of Tend's.
  assert.equal(
    (await fetch(`${origin}/api/state`, { headers: bearer })).status,
    401,
  );
  // Kept as something that can't be turned back into it.
  const { rows } = await db.query(
    "SELECT row_to_json(o)::text AS row FROM tend_outside o WHERE id=$1",
    [id],
  );
  assert.ok(!rows[0].row.includes(key));
  assert.ok(!JSON.stringify((await call(ana, "/outside")).body).includes(key));

  // Nobody else sees it or can take it away.
  assert.deepEqual((await call(ben, "/outside")).body.links, []);
  await call(ben, `/outside/${id}/remove`, {});
  assert.equal(await ask(bearer), 200);
  await call(ana, `/outside/${id}/remove`, {});
  assert.equal(await ask(bearer), 401);

  // A visitor looking at the sample has nothing to connect.
  const visitor = await someone("", true);
  const refused = await call(visitor, "/outside", { name: "Claude" });
  assert.notEqual(refused.status, 200);
});

test("yes on the card is a person's, with a code the model is never told", async () => {
  for (const older of [false, true]) {
    // A chat on its own servers, which is sent back there and not here.
    const token = await signIn(
      ana,
      older ? "Old chat" : "New chat",
      "https://chat.example/callback",
    );
    const { client, ask } = await connect(token, older, true);
    const { tools } = await client.listTools();
    const decide = tools.find((one) => one.name === "decide_suggestion")!;
    // The chat keeps it from the model by this.
    assert.deepEqual(decide._meta, { ui: { visibility: ["app"] } });
    const uri = (
      tools.find((one) => one.name === "suggest_changes")!._meta as {
        ui: { resourceUri: string };
      }
    ).ui.resourceUri;
    const { contents } = await client.readResource({ uri });
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    const page = (contents[0] as { text: string }).text;
    assert.match(page, /decide_suggestion/);
    // It fetches nothing, and puts nothing it was told in as markup.
    assert.doesNotMatch(page, /<(script|link|img|iframe)[^>]+(src|href)=/i);
    assert.doesNotMatch(page, /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML/);

    const row = older ? 21 : 20;
    const suggest = () =>
      client.callTool({
        name: "suggest_changes",
        arguments: {
          title: "A note",
          why: "They asked for a note.",
          changes: [{ cell: `Orders!B${row}`, content: "Hello" }],
        },
      });
    const made = await suggest();
    const { id } = made.structuredContent as { id: string };
    const code = (made._meta as Record<string, string>)["tend/code"];
    assert.ok(code.length > 20);
    // Nowhere a model reads.
    assert.ok(
      !JSON.stringify([made.content, made.structuredContent]).includes(code),
    );

    // A guess is refused, and costs the code it was a guess at.
    const press = (with_: string, yes = true) =>
      client.callTool({
        name: "decide_suggestion",
        arguments: { id, code: with_, yes },
      });
    assert.ok((await press("a guess")).isError);
    assert.ok((await press(code)).isError);
    assert.equal(await inCell(ana, 0, row, 2), "");
    // And no code but its own opens a suggestion.
    const other = await suggest();
    assert.ok(
      (await press((other._meta as Record<string, string>)["tend/code"]))
        .isError,
    );

    const again = await suggest();
    const card = again.structuredContent as { id: string };
    const yes = await client.callTool({
      name: "decide_suggestion",
      arguments: {
        id: card.id,
        code: (again._meta as Record<string, string>)["tend/code"],
        yes: true,
      },
    });
    assert.equal(
      (yes.structuredContent as { status: string }).status,
      "yes",
      JSON.stringify(yes),
    );
    assert.equal(await inCell(ana, 0, row, 2), "Hello");
    assert.equal(
      (await ask("suggestion_status", { id: card.id })).status,
      "yes",
    );

    // What was worked out comes with a table to draw beside it.
    const sum = await client.callTool({
      name: "total_up",
      arguments: {
        sheet: "Orders",
        where: [{ column: "Who", op: "=", value: "Whitmore Hotel" }],
        measures: [{ column: "Amount", fn: "sum" }],
      },
    });
    assert.deepEqual(
      (sum.structuredContent as { card: { rows: string[][] } }).card.rows,
      [["600"]],
    );
    await client.close();
  }
  // One on somebody's own computer can read what it was given and say it is a
  // chat like that. It is offered no button and handed no code, however it
  // came in. Nor is one that shows no cards.
  for (const [given, cards] of [
    [(await keyFor(ana, "Coder")).key, true],
    [await signIn(ana, "Signed in coder", "http://127.0.0.1:4949/cb"), true],
    [await signIn(ana, "Plain chat", "https://chat.example/callback"), false],
  ] as const)
    for (const older of [false, true]) {
      const { client, names } = await connect(given, older, cards);
      assert.ok(!(await names()).includes("decide_suggestion"));
      const made = await client.callTool({
        name: "suggest_changes",
        arguments: {
          title: "A note",
          why: "They asked for a note.",
          changes: [{ cell: "Orders!B30", content: "Hello" }],
        },
      });
      assert.ok(!made.isError, JSON.stringify(made));
      assert.equal(made._meta?.["tend/code"], undefined);
      const pressed = await client
        .callTool({
          name: "decide_suggestion",
          arguments: {
            id: (made.structuredContent as { id: string }).id,
            code: "x",
            yes: true,
          },
        })
        .catch(() => ({ isError: true }));
      assert.ok(pressed.isError);
      await client.close();
    }
  assert.equal(await inCell(ana, 0, 30, 2), "");
});

test("only an address that is https and not this computer is somewhere else", () => {
  assert.ok(isHosted(["https://claude.ai/api/mcp/auth_callback"]));
  for (const no of [
    [],
    null,
    ["http://127.0.0.1:4949/cb"],
    ["https://localhost/cb"],
    ["https://127.0.0.1/cb"],
    ["https://[::1]/cb"],
    ["https://a.localhost/cb"],
    ["cursor://anysphere/cb"],
    ["not an address"],
    // One of them is enough to be sent back here.
    ["https://chat.example/cb", "http://localhost:3000/cb"],
  ])
    assert.ok(!isHosted(no), JSON.stringify(no));
});

test("it can do what the person can there, on the day, and no more", async () => {
  const place = `ws-${ana.id}`;
  const link = await call(ana, "/invites", { role: "viewer", money: false });
  await call(ben, "/invites/join", {
    token: link.body.link.split("#join=")[1],
  });
  const { key } = await keyFor(ben, "Claude", place);
  const looking = await connect(key);
  // He may look and not ask, and not see the money accounts.
  const names = await looking.names();
  assert.ok(names.includes("total_up"));
  for (const no of ["suggest_changes", "suggest_rows", "search_payments"])
    assert.ok(!names.includes(no), no);
  const around = await looking.ask("look_around");
  assert.equal(around.workbook.name, "Café books");
  assert.equal(around.you_may.suggest_changes, false);
  assert.equal(around.you_may.see_payments, false);
  await assert.rejects(
    looking.ask("suggest_changes", {
      title: "x",
      why: "xxx",
      changes: [{ cell: "Orders!A1", content: "x" }],
    }),
  );

  // Let edit from now on, so may what he brought, under his name.
  await call(ana, `/people/${ben.id}`, { role: "editor", money: false });
  const more = await connect(key);
  const made = await more.ask("suggest_changes", {
    title: "A note",
    why: "Ben asked for it.",
    changes: [{ cell: "Orders!G1", content: "Notes" }],
  });
  const state = (await call(ana, "/state")).body;
  assert.match(state.activity[0].action, /Ben Fictional’s Claude suggested/);
  assert.equal(made.status, "waiting");

  // And out he goes, with it.
  await call(ana, `/people/${ben.id}/remove`, {});
  await assert.rejects(more.ask("look_around"));
});

test("a range is read the way people write one", () => {
  const at = {
    sheet: "Orders",
    start_row: 2,
    end_row: 9,
    start_column: 2,
    end_column: 4,
  };
  assert.deepEqual(areaOf("Orders!B2:D9"), at);
  assert.deepEqual(areaOf("Orders!$d$9:b2"), at);
  assert.deepEqual(areaOf("'Running costs'!A1"), {
    sheet: "'Running costs'",
    start_row: 1,
    end_row: 1,
    start_column: 1,
    end_column: 1,
  });
  for (const no of ["Orders", "A1", "Orders!", "Orders!1:2", "!A1"])
    assert.throws(() => areaOf(no));
});
