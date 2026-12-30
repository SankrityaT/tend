import assert from "node:assert/strict";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomUUID,
  sign,
} from "node:crypto";
import test, { after, before } from "node:test";
import { aware } from "../server/aware.js";
import { decode, encode } from "../server/calculation.js";
import {
  addConnection,
  dueConnections,
  getConnection,
  migrateConnections,
} from "../server/connections.js";
import { requestScope } from "../server/context.js";
import {
  BELLS,
  hangBell,
  keepBellSecret,
  ring,
  takeBellDown,
  type Knock,
} from "../server/doorbell.js";
import { blank, type Feedline, type Wire } from "../server/feeds.js";
import { withWhatArrived } from "../server/landed.js";
import { keepLines, lately, linesOf, whatCameIn } from "../server/ledger.js";
import { readFeedSheet } from "../server/reconcile.js";
import {
  Conflict,
  deleteWorkspace,
  getState,
  migrate,
  mutate,
  pool,
} from "../server/store.js";
import { syncConnection } from "../server/sync-run.js";
import { goBackTo, listVersions } from "../server/versions.js";
import { aboutItself } from "./provider-fixture.js";

/**
 * An account that rings, what is kept of what it brings, and who hears of it.
 * Every key and secret here was made up for this file.
 */
const ORIGIN = "https://tend.example";
const ids: string[] = [];
before(async () => {
  await migrate();
  await migrateConnections();
});
after(async () => {
  for (const id of ids) await deleteWorkspace(id).catch(() => {});
  await pool.end();
});
async function inWorkspace(run: (id: string) => Promise<void>) {
  const id = "test-" + randomUUID();
  ids.push(id);
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const s = await getState(id);
    await mutate(s.revision, (now) => {
      now.importedWorkbook = now.workbook;
    });
    await run(id);
  });
}
const line = (lineId: string, over: Partial<Feedline> = {}): Feedline => ({
  ...blank(),
  lineId,
  businessDate: "2026-12-20",
  description: "Card payment",
  gross: 14,
  net: 13.5,
  currency: "GBP",
  ...over,
});
const never: Wire = async () => {
  throw new Error("Nothing here should be fetched.");
};
/** Square with these payments, however often it is asked. */
const square =
  (payments: () => unknown[]): Wire =>
  async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(
        aboutItself(url) ??
          (url.includes("/payments") ? { payments: payments() } : {}),
      ),
  });
const payment = (id: string, amount = 1400) => ({
  id,
  created_at: "2026-12-20T10:30:00.000Z",
  updated_at: "2026-12-20T10:30:00.000Z",
  total_money: { amount, currency: "GBP" },
  status: "COMPLETED",
  source_type: "CARD",
  location_id: "L1",
});
const till = () =>
  addConnection({
    feed: "square",
    label: "Harbour till",
    credential: { token: "EAAAmadeup1234" },
    sheet: "Square",
    every: 0,
  });

test("only the provider can ring: its own signature, on these bytes, just now", async () => {
  const body = Buffer.from('{"type":"payout.paid"}');
  const now = Date.parse("2026-12-25T12:00:00Z"),
    at = String(now / 1000);
  const knock = (headers: Record<string, string>, over = {}): Knock => ({
    header: (name) => headers[name],
    body,
    address: `${ORIGIN}/api/hooks/x`,
    secret: "whsec_madeup",
    key: async () => null,
    now,
    ...over,
  });
  const stripe = (t = at, secret = "whsec_madeup") =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  const real = (feed: string, one: Knock) => BELLS[feed].real(one);
  assert.equal(
    await real("stripe", knock({ "stripe-signature": stripe() })),
    true,
  );
  // While a secret is being changed there are two, and one of them is ours.
  assert.equal(
    await real("stripe", knock({ "stripe-signature": `${stripe()},v1=00` })),
    true,
  );
  for (const [why, headers, over] of [
    ["nothing signed", {}, {}],
    ["another secret", { "stripe-signature": stripe(at, "whsec_other") }, {}],
    [
      "an old one sent again",
      { "stripe-signature": stripe(String(now / 1000 - 301)) },
      {},
    ],
    [
      "another body",
      { "stripe-signature": stripe() },
      { body: Buffer.from("{}") },
    ],
    [
      "the scheme that is only for tests",
      { "stripe-signature": stripe().replace("v1=", "v0=") },
      {},
    ],
  ] as const)
    assert.equal(
      await real("stripe", knock(headers as Record<string, string>, over)),
      false,
      why,
    );

  const signed = createHmac("sha256", "whsec_madeup")
    .update(`${ORIGIN}/api/hooks/x${body}`)
    .digest("base64");
  const header = { "x-square-hmacsha256-signature": signed };
  assert.equal(await real("square", knock(header)), true);
  assert.equal(
    await real("square", knock(header, { address: `${ORIGIN}/api/hooks/y` })),
    false,
    "it was sent to somebody else",
  );

  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (head: object, claims: object) => {
    const text = `${part(head)}.${part(claims)}`;
    return `${text}.${sign("sha256", Buffer.from(text), { key: pair.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  const claims = {
    iat: now / 1000,
    request_body_sha256: createHash("sha256").update(body).digest("hex"),
  };
  const key = async () => pair.publicKey.export({ format: "jwk" });
  const plaid = (head: object, said: object) =>
    real("plaid", knock({ "plaid-verification": token(head, said) }, { key }));
  assert.equal(await plaid({ alg: "ES256", kid: "k" }, claims), true);
  assert.equal(await plaid({ alg: "none", kid: "k" }, claims), false);
  assert.equal(
    await plaid(
      { alg: "ES256", kid: "k" },
      { ...claims, iat: now / 1000 - 301 },
    ),
    false,
  );
  assert.equal(
    await plaid(
      { alg: "ES256", kid: "k" },
      { ...claims, request_body_sha256: "0" },
    ),
    false,
  );
});

test("a ring sends it to look, once, and what it brings comes from the provider", async () => {
  await inWorkspace(async () => {
    const made = await till();
    const address = await hangBell(made.id, ORIGIN, never);
    assert.equal(
      await hangBell(made.id, ORIGIN, never),
      address,
      "the same one",
    );
    const door = address.split("/").at(-1)!;
    const body = Buffer.from('{"amount":999999}');
    const signed = {
      header: (name: string) =>
        name === "x-square-hmacsha256-signature"
          ? createHmac("sha256", "madeup-key")
              .update(address)
              .update(body)
              .digest("base64")
          : undefined,
      body,
    };
    const rings = () => ring(door, signed, ORIGIN, never);
    assert.equal(await rings(), "refused", "no telling who it is yet");
    await keepBellSecret(made.id, "madeup-key");
    assert.equal((await getConnection(made.id))!.bell, "waiting");
    assert.ok(
      !JSON.stringify(await getConnection(made.id)).includes("madeup-key"),
    );
    assert.equal(await ring("x".repeat(32), signed, ORIGIN, never), "nobody");
    assert.equal(
      await ring(door, { ...signed, body: Buffer.from("{}") }, ORIGIN, never),
      "refused",
    );
    assert.deepEqual(await dueConnections(), [], "and none of that moved it");

    // It only ever goes when asked, and a ring is asking.
    assert.equal(await rings(), "heard");
    assert.equal(await rings(), "heard");
    assert.deepEqual(
      (await dueConnections()).map((one) => one.id),
      [made.id],
    );
    await syncConnection(
      made.id,
      square(() => [payment("pay_1")]),
    );
    const m = decode((await getState()).importedWorkbook!);
    const rows = readFeedSheet(m, "Square");
    m.free();
    assert.deepEqual(
      rows.map((row) => [row.id, row.gross]),
      [["pay_1", 14]],
    );
    await pool.query(
      "UPDATE tend_connections SET last_at=now()-interval '1 hour' WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(await dueConnections(), [], "answered");

    assert.equal((await getConnection(made.id))!.bell, "on");

    await takeBellDown(made.id, never);
    assert.equal(await rings(), "nobody", "the old address is dead");
    assert.deepEqual(await dueConnections(), []);
  });
});

test("a ring that comes while it is away is still there when it gets back", async () => {
  await inWorkspace(async () => {
    const made = await till();
    await hangBell(made.id, ORIGIN, never);
    let asked = 0;
    const pay = square(() => [payment("pay_1")]);
    await syncConnection(made.id, async (url, init) => {
      if (!asked++)
        await pool.query(
          "UPDATE tend_connections SET rung_at=clock_timestamp()+interval '1 second' WHERE id=$1",
          [made.id],
        );
      return pay(url, init);
    });
    await pool.query(
      "UPDATE tend_connections SET last_at=now()-interval '1 minute' WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(
      (await dueConnections()).map((one) => one.id),
      [made.id],
    );
  });
});

test("everything that arrived is kept, once, whatever becomes of its row", async () => {
  await inWorkspace(async () => {
    await keepLines("square", [
      line("a", { party: "Whitmore", fee: 0.5 }),
      line("b", { gross: 90, net: 88, party: "100% Cotton" }),
      line("c", { currency: "USD" }),
    ]);
    // Asked again: one restated without its fee, one the same, one gone.
    await keepLines(
      "square",
      [
        line("a", { gross: 15, net: 14.5, fee: null }),
        line("b", { gross: 90, net: 88 }),
      ],
      ["c"],
    );
    const a = (await linesOf(["a"])).get("a")!;
    assert.deepEqual([a.gross, a.fee, a.party], [15, 0.5, "Whitmore"]);
    // Another account knew where one of them was paid into.
    await keepLines("square-payouts", [
      line("a", {
        gross: null,
        net: null,
        settlementId: "po_1",
        onlyWhereKnown: true,
      }),
      line("zz", { onlyWhereKnown: true }),
    ]);
    assert.equal((await linesOf(["a"])).get("a")!.settlementId, "po_1");
    assert.equal((await linesOf(["zz"])).size, 0);

    assert.deepEqual(
      (await whatCameIn({})).totals.map((t) => [
        t.currency,
        t.count,
        t.moneyIn,
      ]),
      [["GBP", 2, 102.5]],
      "what was taken back is not counted",
    );
    const found = async (look: Parameters<typeof whatCameIn>[0]) =>
      (await whatCameIn(look)).lines.map((one) => one.party);
    assert.deepEqual(await found({ text: "whit" }), ["Whitmore"]);
    assert.deepEqual(
      await found({ text: "0%" }),
      ["100% Cotton"],
      "not a wildcard",
    );
    assert.deepEqual(await found({ least: 50 }), ["100% Cotton"]);
    assert.deepEqual(await found({ from: "2026-12-21" }), []);
    assert.deepEqual(await found({ feed: "stripe" }), []);
    const week = await lately(7, new Date("2026-12-25T12:00:00Z"));
    assert.deepEqual(
      week.map((one) => one.count),
      [2],
    );
    assert.deepEqual(await lately(3, new Date("2026-12-25T12:00:00Z")), []);
  });
  // And it is nobody else's.
  await inWorkspace(async () => {
    assert.equal((await whatCameIn({})).found, 0);
  });
});

test("an agent is told what is connected, how fresh it is, and what it brought", async () => {
  await inWorkspace(async () => {
    assert.deepEqual(await aware(), []);
    const made = await till();
    const recent = new Date().toISOString();
    await syncConnection(
      made.id,
      square(() => [
        { ...payment("pay_1"), created_at: recent, updated_at: recent },
      ]),
    );
    const [one] = await aware();
    assert.equal(one.name, "Harbour till");
    assert.equal(one.hears, "only when asked");
    assert.equal(one.working, true);
    assert.ok(one.lastAnswered);
    assert.deepEqual(
      one.lastSevenDays.map((week) => [week.count, week.moneyIn]),
      [[1, 14]],
    );
    assert.ok(!JSON.stringify(one).includes("EAAA"));
  });
});

test("a payment that lands while somebody is typing costs them nothing", async () => {
  await inWorkspace(async () => {
    const made = await till();
    let payments = [payment("pay_1")];
    const wire = square(() => payments);
    await syncConnection(made.id, wire);
    // They have this version open, and take out a row and write something.
    const open = await getState();
    const typed = (bytes: string) => {
      const m = decode(bytes);
      m.setUserInput(0, 60, 9, "My own note");
      const out = encode(m);
      m.free();
      return out;
    };
    const mine = typed(open.importedWorkbook!);
    payments = [payment("pay_1"), payment("pay_2", 2500)];
    await syncConnection(made.id, wire);
    assert.ok((await getState()).revision > open.revision);

    const both = await withWhatArrived(mine, open.revision);
    assert.equal(both.revision, (await getState()).revision);
    const m = decode(both.bytes);
    assert.equal(m.getFormattedCellValue(0, 60, 9), "My own note");
    assert.deepEqual(
      readFeedSheet(m, "Square").map((row) => [row.id, row.gross]),
      [
        ["pay_1", 14],
        ["pay_2", 25],
      ],
    );
    m.free();

    // Somebody else's decision about the workbook is another matter.
    await mutate((await getState()).revision, (s) => {
      s.importedWorkbook = typed(s.importedWorkbook!);
    });
    await assert.rejects(withWhatArrived(mine, open.revision), Conflict);
  });
});

test("what arrived is only put onto a copy where it comes out the same", async () => {
  await inWorkspace(async () => {
    const made = await till();
    let payments = [payment("pay_1"), payment("pay_2", 2500)];
    const wire = square(() => payments);
    await syncConnection(made.id, wire);
    // A person's change, so that this is what everything lands on top of.
    await mutate((await getState()).revision, (s) => {
      s.importedWorkbook = edited(s.importedWorkbook!, () => {});
    });
    const open = await getState();
    const square1 = (m: ReturnType<typeof decode>) =>
      m.getWorksheetsProperties().findIndex((one) => one.name === "Square");
    // They take a row out, and what is said about it next does not bring it
    // back. The one that is still there is changed.
    const without = edited(open.importedWorkbook!, (m) =>
      m.deleteRows(square1(m), 2, 1),
    );
    payments = [
      { ...payment("pay_1", 1500), status: "APPROVED" },
      { ...payment("pay_2", 2600), status: "APPROVED" },
    ];
    await syncConnection(made.id, wire);
    const both = await withWhatArrived(without, open.revision);
    const m = decode(both.bytes);
    assert.deepEqual(
      readFeedSheet(m, "Square").map((row) => [row.id, row.gross]),
      [["pay_2", 26]],
    );
    m.free();
    // They have renamed the sheet. A second one beside it would count twice.
    const renamed = edited(open.importedWorkbook!, (m) =>
      m.renameSheet(square1(m), "Sales"),
    );
    await assert.rejects(withWhatArrived(renamed, open.revision), Conflict);
  });
});
function edited(bytes: string, change: (m: ReturnType<typeof decode>) => void) {
  const m = decode(bytes);
  change(m);
  const out = encode(m);
  m.free();
  return out;
}

test("going back to before an account was connected loses nothing it brought", async () => {
  await inWorkspace(async (id) => {
    const made = await till();
    // Received in summer. Asked afresh, a till only goes back two months.
    const summer = {
      ...payment("pay_old"),
      created_at: "2026-06-01T10:00:00.000Z",
      updated_at: "2026-06-01T10:00:00.000Z",
    };
    let payments: unknown[] = [summer, payment("pay_1")];
    const wire = square(() => payments);
    await syncConnection(made.id, wire);
    const kept = await listVersions(pool, id, await getState());
    const first = kept.at(-1)!;
    await mutate((await getState()).revision, async (s, db) => {
      s.importedWorkbook = (await goBackTo(db, id, s, first.id)).workbook;
    });
    const rows = async () => {
      const m = decode((await getState()).importedWorkbook!);
      const all = m
        .getWorksheetsProperties()
        .some((one) => one.name === "Square")
        ? readFeedSheet(m, "Square").map((row) => row.id)
        : [];
      m.free();
      return all.sort();
    };
    assert.deepEqual(await rows(), []);
    payments = [payment("pay_1")];
    await syncConnection(made.id, wire);
    assert.deepEqual(await rows(), ["pay_1", "pay_old"]);
    // Once. A row taken out by hand after that stays out.
    await mutate((await getState()).revision, (s) => {
      s.importedWorkbook = edited(s.importedWorkbook!, (m) => {
        const at = m
          .getWorksheetsProperties()
          .findIndex((one) => one.name === "Square");
        m.deleteRows(at, 2, 1);
      });
    });
    const left = await rows();
    payments = [];
    await syncConnection(made.id, wire);
    assert.deepEqual(await rows(), left);
  });
});

test("a card that was declined is listed and is not money that came in", async () => {
  await inWorkspace(async () => {
    await keepLines("square", [
      line("a", { status: "COMPLETED" }),
      line("b", { status: "FAILED", gross: 500, net: 500 }),
      line("c", { status: "CANCELED", gross: 70, net: 70 }),
    ]);
    const out = await whatCameIn({});
    assert.equal(out.found, 3);
    assert.equal(out.lines.length, 3);
    assert.deepEqual(
      out.totals.map((t) => [t.count, t.didNotGoThrough, t.moneyIn]),
      [[1, 2, 13.5]],
    );
  });
});

test("a bank that could not be told where to ring is not said to", async () => {
  await inWorkspace(async () => {
    const made = await addConnection({
      feed: "plaid",
      label: "Harbour bank",
      credential: { clientId: "c", secret: "madeup", accessToken: "madeup" },
      sheet: "Bank",
      every: 60,
    });
    const refuses: Wire = async () => ({
      ok: false,
      status: 400,
      headers: { get: () => null },
      text: async () => "{}",
    });
    await assert.rejects(hangBell(made.id, ORIGIN, refuses));
    assert.equal((await getConnection(made.id))!.bell, null);
  });
});
