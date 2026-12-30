import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestScope } from "../server/context.js";
import { decode } from "../server/calculation.js";
import { getState, migrate, mutate, pool } from "../server/store.js";
import {
  addConnection,
  changeSheet,
  dueConnections,
  getConnection,
  migrateConnections,
  replaceCredential,
  troubled,
} from "../server/connections.js";
import { syncConnection, syncEveryoneDue } from "../server/sync-run.js";
import { readFeedSheet } from "../server/reconcile.js";
import type { Wire } from "../server/feeds.js";

/**
 * The clock runs with nobody watching and no request behind it, which
 * means no workspace either. Everything it reaches has to be told whose
 * books it is working on, and there is no user to notice when it is not:
 * a connection that never runs looks exactly like a provider with
 * nothing new to say.
 */

const ids: string[] = [];
after(async () => {
  for (const id of ids)
    await pool.query("DELETE FROM tend_workspaces WHERE id=$1", [id]);
  await pool.end();
});

async function workspace(owner: string) {
  await migrate();
  await migrateConnections();
  const id = "test-" + randomUUID();
  ids.push(id);
  const state = await getState(id);
  await mutate(
    state.revision,
    (s) => {
      s.importedWorkbook = s.workbook;
    },
    id,
  );
  // Signing in is what writes this, and the clock is what reads it.
  await pool.query(
    "INSERT INTO tend_access(user_id,workspace_id,sample) VALUES($1,$2,false) ON CONFLICT(user_id) DO UPDATE SET workspace_id=$2",
    [owner, id],
  );
  return id;
}

const payment = (id: string, minor: number) => ({
  id,
  created_at: "2026-04-15T10:30:00.000Z",
  total_money: { amount: minor, currency: "GBP" },
  processing_fee: [{ amount_money: { amount: 41, currency: "GBP" } }],
  status: "COMPLETED",
  source_type: "CARD",
  location_id: "L1",
});

/**
 * Square, answering once per question and then empty. Each till has its
 * own token and so its own answers: one wire serves the whole clock, and
 * a wire that ran dry after the first connection would prove nothing
 * about the second.
 */
const saying = (payments: unknown[]): Wire => {
  const seen = new Set<string>();
  return async (url, init) => {
    const who = init?.headers?.Authorization ?? "";
    const kind = url.includes("/refunds")
      ? "refunds"
      : url.includes("/disputes")
        ? "disputes"
        : url.includes("/locations")
          ? "locations"
          : "payments";
    let body: object = {};
    if (kind === "locations")
      body = {
        locations: [{ id: "L1", name: "Alder Court", currency: "GBP" }],
      };
    else if (!seen.has(`${who} ${kind}`)) {
      seen.add(`${who} ${kind}`);
      if (kind === "payments") body = { payments };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
};

test("the clock runs for the people who actually have connections", async () => {
  const one = await workspace("owner-one-" + randomUUID());
  const two = await workspace("owner-two-" + randomUUID());

  // Named for this run only: the clock sweeps the whole database, and
  // other test files are putting connections in it at the same time.
  const mine = randomUUID().slice(0, 8);
  const tills = [`Alder Court ${mine}`, `Beck Lane ${mine}`];
  for (const [id, label] of [
    [one, tills[0]],
    [two, tills[1]],
  ] as const)
    await requestScope.run({ id, userId: "test", sample: false }, async () => {
      await addConnection({
        feed: "square",
        label,
        credential: { token: "EAAAtok" + id.slice(-8) },
        sheet: "Square",
        // Set to run on its own, which is the whole point of it.
        every: 60,
      });
    });

  // No workspace in scope. This is exactly how the clock calls it, and
  // before this it answered for a workspace called "local" that nobody
  // in this test owns, so both tills stayed empty forever.
  const ran = (await syncEveryoneDue(saying([payment("pay_a", 1400)]))).filter(
    (r) => tills.includes(r.label),
  );
  const labels = ran.map((r) => r.label);
  assert.ok(labels.includes(tills[0]), "one owner's till ran");
  assert.ok(labels.includes(tills[1]), "and so did the other's");
  assert.deepEqual(
    ran.filter((r) => r.error).map((r) => `${r.label}: ${r.error}`),
    [],
    "with nothing failing",
  );

  for (const id of [one, two])
    await requestScope.run({ id, userId: "test", sample: false }, async () => {
      const m = decode((await getState(id)).importedWorkbook!);
      const rows = readFeedSheet(m, "Square");
      m.free();
      assert.equal(rows.length, 1, `${id} got its takings`);
      assert.equal(rows[0].id, "pay_a");
    });
});

test("a connection only asked for by hand is left alone by the clock", async () => {
  const id = await workspace("owner-hand-" + randomUUID());
  const label = `Only when I say so ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokhand" },
      sheet: "Square",
      every: 0,
    });
  });
  const ran = await syncEveryoneDue(saying([payment("pay_b", 900)]));
  assert.equal(
    ran.filter((r) => r.label === label).length,
    0,
    "nobody asked it to run on its own",
  );
});

/** Square, refusing the key every time, the way a revoked key does. */
const refusing: Wire = async (url) => ({
  ok: url.includes("/locations"),
  status: url.includes("/locations") ? 200 : 401,
  headers: { get: () => null },
  text: async () =>
    url.includes("/locations")
      ? JSON.stringify({ locations: [{ id: "L1", currency: "GBP" }] })
      : JSON.stringify({ errors: [{ detail: "This key is not authorized." }] }),
});

test("a feed that keeps failing is asked less often, and is named", async () => {
  const id = await workspace("owner-broken-" + randomUUID());
  const label = `Broken till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokrevoked" },
      sheet: "Square",
      // A minute, so a run that is not backing off is due again at once.
      every: 1,
    });

    await assert.rejects(syncConnection(made.id, refusing));
    const once = await getConnection(made.id);
    assert.equal(once!.failures, 1, "the run that failed is counted");
    assert.equal(once!.status, "failed");
    assert.equal(once!.lastOkAt, null, "it has never worked");

    // One failure already doubles the wait, and a minute has not passed.
    await pool.query(
      "UPDATE tend_connections SET last_at=now()-interval '90 seconds' WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(
      (await dueConnections()).map((c) => c.label),
      [],
      "ninety seconds is not two minutes",
    );
    // Three more failures and it is hours between tries, not minutes.
    await pool.query(
      "UPDATE tend_connections SET failures=4, last_at=now()-interval '10 minutes' WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(
      (await dueConnections()).map((c) => c.label),
      [],
      "a key nobody has fixed is not worth asking about every minute",
    );

    // And meanwhile the owner is told, in the provider's own words.
    const hurt = await troubled();
    const mine = hurt.find((one) => one.label === label)!;
    assert.ok(mine, "it is named");
    assert.equal(mine.failures, 4);
    assert.match(mine.error, /not authorized/);
    assert.ok(mine.since, "and there is a date to say since when");
  });
});

test("one run that works clears the whole streak", async () => {
  const id = await workspace("owner-mended-" + randomUUID());
  const label = `Mended till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokmends" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(syncConnection(made.id, refusing));
    assert.equal((await getConnection(made.id))!.failures, 1);

    await syncConnection(made.id, saying([payment("pay_c", 500)]));
    const better = await getConnection(made.id);
    assert.equal(better!.failures, 0, "the streak is over, not decremented");
    assert.equal(better!.status, "ready");
    assert.ok(better!.lastOkAt, "and it knows when it last worked");
    assert.deepEqual(
      (await troubled()).filter((one) => one.label === label),
      [],
      "and it is no longer anybody's problem",
    );
  });
});

test("a run the process died in the middle of comes back on its own", async () => {
  const id = await workspace("owner-killed-" + randomUUID());
  const label = `Interrupted till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokdied" },
      sheet: "Square",
      every: 60,
    });
    // What a killed process leaves behind: it said it had started and
    // nothing ever said it stopped.
    await pool.query(
      "UPDATE tend_connections SET status='working', working_since=now(), last_at=NULL WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(
      (await dueConnections()).map((one) => one.label),
      [],
      "while it might still be alive, it is left alone",
    );

    // Long enough that no real run is still going.
    await pool.query(
      "UPDATE tend_connections SET working_since=now()-interval '2 hours' WHERE id=$1",
      [made.id],
    );
    assert.deepEqual(
      (await dueConnections()).map((one) => one.label),
      [label],
      "and then it is its turn again rather than never again",
    );

    const ran = await syncEveryoneDue(saying([payment("pay_d", 700)]));
    assert.ok(
      ran.some((one) => one.label === label && !one.error),
      "and it runs",
    );
    const after = await getConnection(made.id);
    assert.equal(after!.status, "ready");
    assert.equal(after!.workingSince, null, "nothing is left half claimed");
  });
});

test("one failed run is a blip and is not put on the first screen", async () => {
  const id = await workspace("owner-blip-" + randomUUID());
  const label = `Blip till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokblip" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(syncConnection(made.id, refusing));
    assert.equal((await getConnection(made.id))!.failures, 1);
    assert.deepEqual(
      (await troubled()).filter((one) => one.label === label),
      [],
      "a provider having a moment is not a feed that has stopped",
    );

    // Twice in a row is a pattern, and then it is said.
    await assert.rejects(syncConnection(made.id, refusing));
    assert.equal(
      (await troubled()).filter((one) => one.label === label).length,
      1,
      "and the second time it is worth saying",
    );
  });
});

test("a new key mends a connection without losing where it had got to", async () => {
  const id = await workspace("owner-rotated-" + randomUUID());
  const label = `Rotated till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokold" },
      sheet: "Square",
      every: 60,
    });
    // It works once, so it has somewhere it got to, and then the key
    // is revoked and it fails twice, which is the state people are in.
    await syncConnection(made.id, saying([payment("pay_e", 900)]));
    const working = await getConnection(made.id);
    assert.ok(working!.cursor.at, "it knows where it got to");
    await assert.rejects(syncConnection(made.id, refusing));
    await assert.rejects(syncConnection(made.id, refusing));
    assert.equal((await getConnection(made.id))!.failures, 2);
    assert.equal((await troubled()).filter((o) => o.label === label).length, 1);

    const mended = await replaceCredential(made.id, { token: "EAAAtoknew" });
    assert.equal(mended.status, "ready");
    assert.equal(mended.error, null);
    assert.equal(mended.failures, 0, "the old key's streak is over");
    assert.deepEqual(
      mended.cursor,
      working!.cursor,
      "same place in the history, so nothing is asked for twice",
    );
    assert.equal(mended.sheet, "Square", "and it still lands where it did");
    assert.equal(mended.every, 60);
    assert.notEqual(
      mended.fingerprint,
      working!.fingerprint,
      "and it is visibly a different key",
    );
    assert.deepEqual(
      (await troubled()).filter((o) => o.label === label),
      [],
      "and it is no longer anybody's problem",
    );
  });
});

test("a replacement with nothing in it is refused rather than kept", async () => {
  const id = await workspace("owner-empty-" + randomUUID());
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: `Till ${randomUUID().slice(0, 8)}`,
      credential: { token: "EAAAtokreal" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(
      replaceCredential(made.id, {}),
      /needs/,
      "a connection with no key is worse than one with a bad key",
    );
    const same = await getConnection(made.id);
    assert.ok(same!.fingerprint, "and the one it had is untouched");
  });
});

test("a connection can be pointed at another sheet without asking twice", async () => {
  const id = await workspace("owner-renamed-" + randomUUID());
  const label = `Moved till ${randomUUID().slice(0, 8)}`;
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label,
      credential: { token: "EAAAtokmoved" },
      sheet: "Square",
      every: 60,
    });
    await syncConnection(made.id, saying([payment("pay_f", 1200)]));
    const was = await getConnection(made.id);
    assert.ok(was!.cursor.at, "it has got somewhere");

    // The owner renames the sheet in the grid; the connection is told.
    const moved = await changeSheet(made.id, "Card sales");
    assert.equal(moved.sheet, "Card sales");
    assert.deepEqual(
      moved.cursor,
      was!.cursor,
      "where it had got to does not move, so nothing is asked for twice",
    );
    assert.equal(moved.status, was!.status);
    assert.equal(moved.fingerprint, was!.fingerprint, "same key");
  });
});

test("a connection cannot be pointed at nothing", async () => {
  const id = await workspace("owner-nowhere-" + randomUUID());
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: `Till ${randomUUID().slice(0, 8)}`,
      credential: { token: "EAAAtoknowhere" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(changeSheet(made.id, "   "), /Say which sheet/);
    assert.equal((await getConnection(made.id))!.sheet, "Square");
  });
});

test("how a feed failed is recorded, not only that it did", async () => {
  const id = await workspace("owner-kinds-" + randomUUID());
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: `Refused till ${randomUUID().slice(0, 8)}`,
      credential: { token: "EAAAtokrefused" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(syncConnection(made.id, refusing));
    await assert.rejects(syncConnection(made.id, refusing));
    const [one] = (await troubled()).filter((t) => t.id === made.id);
    assert.equal(one.kind, "refused");
    // What the owner is told says what to do about it.
    assert.equal(one.says, "Its key was refused, so it needs a new one.");
    assert.ok(
      !one.says.includes("Square"),
      "whatever says this has just named the connection",
    );
    // And the provider's own words are still kept, for the screen that
    // is already about this connection.
    assert.match(one.error, /not authorized/);
  });
});

test("a provider nobody could reach is not a refused key", async () => {
  const id = await workspace("owner-unreachable-" + randomUUID());
  const nothing: Wire = async () => {
    throw new Error("getaddrinfo ENOTFOUND connect.squareup.com");
  };
  await requestScope.run({ id, userId: "test", sample: false }, async () => {
    const made = await addConnection({
      feed: "square",
      label: `Offline till ${randomUUID().slice(0, 8)}`,
      credential: { token: "EAAAtokoffline" },
      sheet: "Square",
      every: 60,
    });
    await assert.rejects(syncConnection(made.id, nothing));
    await assert.rejects(syncConnection(made.id, nothing));
    const [one] = (await troubled()).filter((t) => t.id === made.id);
    assert.equal(one.kind, "unreachable");
    assert.equal(one.says, "It could not be reached.");
  });
});
