import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import ExcelJS from "exceljs";
import { access } from "node:fs/promises";
test(
  "real sessions isolate samples, private originals, reports, runs, proposals, exports and deletion",
  { timeout: 60000 },
  async () => {
    const origin = "http://127.0.0.1:4322";
    const server = spawn(
      process.execPath,
      ["--import", "tsx", "server/index.ts"],
      {
        env: {
          ...process.env,
          PORT: "4322",
          APP_ORIGIN: origin,
          TEND_WORKSPACE_ID: "",
          TEND_PUBLIC: "false",
          OPENAI_API_KEY: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let diagnostics = "";
    server.stderr.on("data", (b) => {
      diagnostics += String(b).slice(0, 2000);
    });
    server.stdout.resume();
    const db = new pg.Client({
      connectionString:
        process.env.DATABASE_URL ?? "postgresql://tend@127.0.0.1:55439/tend",
    });
    await db.connect();
    const users: string[] = [],
      runIds: string[] = [];
    const request = (
      path: string,
      cookie = "",
      body?: unknown,
      headers: Record<string, string> = {},
    ) =>
      fetch(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "X-Tend-Client": "local-ui",
          "Content-Type": "application/json",
          ...headers,
        },
        body:
          body === undefined
            ? undefined
            : Buffer.isBuffer(body)
              ? new Uint8Array(body)
              : JSON.stringify(body),
      });
    async function login(
      anonymous = false,
    ): Promise<{ id: string; cookie: string }> {
      const r = await request(
        anonymous ? "/auth/sign-in/anonymous" : "/auth/sign-up/email",
        "",
        anonymous
          ? {}
          : {
              name: "Fictional QA owner",
              email: `qa-${crypto.randomUUID()}@example.invalid`,
              password: crypto.randomUUID() + "-test",
            },
      );
      // Only so many can sign up at once, and another test may be doing it.
      if (r.status === 429) {
        await delay(2500);
        return login(anonymous);
      }
      assert.equal(r.status, 200);
      const value = await r.json();
      users.push(value.user.id);
      const cookie = r.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      assert.ok(cookie);
      return { id: value.user.id, cookie };
    }
    try {
      //A minute, because this waits under the load of the whole
      // suite running beside it: the server itself starts in about one.
      // Falling out of this loop without the server up used to leave the
      // first real request to fail as a bare connection refusal, which
      // says nothing about what actually went wrong.
      let up = false;
      for (let n = 0; n < 600 && !up; n++) {
        if (server.exitCode !== null)
          throw new Error("Test server failed: " + diagnostics);
        try {
          up = (await request("/health")).ok;
        } catch {}
        if (!up) await delay(100);
      }
      if (!up)
        throw new Error(
          "Test server never answered /healthwithin a minute. " + diagnostics,
        );
      assert.equal((await request("/state")).status, 401);
      // Told to wait, it is for seconds. It said millions of years once.
      let wait: string | null = null;
      for (let n = 0; n < 40 && !wait; n++)
        wait = (
          await request("/auth/sign-in/email", "", {
            email: "nobody@example.invalid",
            password: "not a password",
          })
        ).headers.get("X-Retry-After");
      assert.ok(Number(wait) > 0 && Number(wait) <= 60, `${wait} seconds`);
      assert.equal(
        (
          await request("/agent/runs", "", {
            revision: 0,
            question: "review",
            requestId: crypto.randomUUID(),
          })
        ).status,
        401,
      );
      const a = await login(),
        b = await login(),
        sample = await login(true),
        sample2 = await login(true);
      const initial = await (await request("/state", a.cookie)).json();
      await request("/state", b.cookie);
      await request("/state", sample.cookie);
      await request("/state", sample2.cookie);
      assert.equal(initial.projects.length, 1);
      const sampleRules = await request("/rules", sample.cookie, {
        revision: 0,
        owner: "Sample A only",
      });
      assert.equal(sampleRules.status, 200);
      assert.notEqual(
        (await (await request("/state", sample2.cookie)).json()).rules.owner,
        "Sample A only",
      );
      assert.equal(
        (
          await request(
            "/import/workbook",
            sample.cookie,
            Buffer.from("blocked"),
            {
              "Content-Type": "application/octet-stream",
              "X-File-Name": "blocked.xlsx",
              "X-Tend-Revision": "1",
            },
          )
        ).status,
        403,
      );
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet("Private fixture").getCell("A1").value =
        "QA-private-marker";
      const bytes = Buffer.from(await wb.xlsx.writeBuffer());
      const uploaded = await request("/import/workbook", a.cookie, bytes, {
        "Content-Type": "application/octet-stream",
        "X-File-Name": "private-qa.xlsx",
        "X-Tend-Revision": "0",
      });
      assert.equal(uploaded.status, 200);
      const originals = await (await request("/originals", a.cookie)).json();
      assert.equal(originals.length, 1);
      assert.deepEqual(
        Buffer.from(
          await (
            await request("/originals/" + originals[0].id, a.cookie)
          ).arrayBuffer(),
        ),
        bytes,
      );
      assert.equal(
        (await request("/originals/" + originals[0].id, b.cookie)).status,
        404,
      );
      assert.deepEqual(
        await (await request("/originals", b.cookie)).json(),
        [],
      );
      assert.equal(
        (await request("/export?independent=true", b.cookie)).status,
        400,
      );
      assert.equal(
        (await request("/export?independent=true", a.cookie)).status,
        200,
      );
      const rules = await (
        await request("/rules", a.cookie, { revision: 1, owner: "Private A" })
      ).json();
      const approved = await (
        await request("/approve", a.cookie, {
          revision: rules.revision,
          acknowledgeExceptions: false,
        })
      ).json();
      assert.equal(approved.reports.length, 1);
      assert.equal(
        (await request("/reports/" + approved.reports[0].id, b.cookie)).status,
        400,
      );
      assert.equal(
        (await request("/export?report=" + approved.reports[0].id, b.cookie))
          .status,
        400,
      );
      const reqId = crypto.randomUUID();
      const run = await (
        await request("/agent/runs", a.cookie, {
          revision: approved.revision,
          question: "Review the imported workbook",
          requestId: reqId,
        })
      ).json();
      assert.ok(run.id);
      runIds.push(run.id);
      assert.equal(
        (await request("/agent/runs/" + run.id, b.cookie)).status,
        400,
      );
      assert.equal(
        (await request("/agent/runs/" + run.id + "/cancel", b.cookie, {}))
          .status,
        400,
      );
      let finished;
      for (let i = 0; i < 40; i++) {
        finished = await (
          await request("/agent/runs/" + run.id, a.cookie)
        ).json();
        if (finished.status !== "running") break;
        await delay(50);
      }
      assert.equal(finished.status, "completed");
      const proposalId = crypto.randomUUID();
      await db.query(
        "INSERT INTO tend_proposals(id,workspace_id,run_id,base_revision,kind,payload,rationale,sources) VALUES($1,$2,$3,$4,'mapping',$5,'Fictional QA test','[]')",
        [
          proposalId,
          "ws-" + a.id,
          run.id,
          finished.output.baseRevision,
          { alias: "QA vendor", vendor: "QA vendor", code: "100" },
        ],
      );
      assert.deepEqual(
        await (await request("/proposals", b.cookie)).json(),
        [],
      );
      assert.equal(
        (
          await request("/proposals/" + proposalId + "/decision", b.cookie, {
            revision: 0,
            approve: true,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request("/agent/ask", a.cookie, {
            revision: 0,
            question: "legacy",
          })
        ).status,
        410,
      );
      const files = (
        await db.query(
          "SELECT path FROM tend_originals WHERE workspace_id=$1",
          ["ws-" + a.id],
        )
      ).rows;
      assert.equal(
        (
          await request("/workspace/delete", a.cookie, {
            confirmation: "DELETE WORKSPACE",
          })
        ).status,
        200,
      );
      await assert.rejects(() => access(files[0].path));
      assert.equal(
        (
          await db.query("SELECT id FROM tend_workspaces WHERE id=$1", [
            "ws-" + a.id,
          ])
        ).rows.length,
        0,
      );
      assert.equal(
        (
          await db.query("SELECT id FROM tend_runs WHERE workspace_id=$1", [
            "ws-" + a.id,
          ])
        ).rows.length,
        0,
      );
      assert.equal((await request("/state", b.cookie)).status, 200);
    } finally {
      // The server goes first. It used to go last, after the tidying
      // queries, and that is a cycle: this test's own server holds
      // database connections, so when the pool is short the tidying
      // blocks, and because it blocks the server is never killed, so the
      // pool is shorter for the next run. Four of them were found alive
      // on this machine, one twenty-two hours old, each still holding
      // connections. The suite that hung for four hours hung behind them.
      const stopped = new Promise<void>((r) => {
        if (server.exitCode !== null) r();
        else server.once("exit", () => r());
      });
      server.kill("SIGTERM");
      // And it goes, whether or not it wants to. A server that ignores
      // SIGTERM must not outlive the test that started it.
      const hard = setTimeout(() => server.kill("SIGKILL"), 4000);
      await stopped;
      clearTimeout(hard);
      try {
        for (const id of runIds)
          await db.query("DELETE FROM tend_run_budget WHERE run_id=$1", [id]);
        for (const id of users) {
          await db.query("DELETE FROM tend_workspaces WHERE id=$1", [
            "ws-" + id,
          ]);
          await db.query("DELETE FROM tend_access WHERE user_id=$1", [id]);
          await db.query('DELETE FROM "user" WHERE id=$1', [id]);
        }
      } finally {
        await db.end();
      }
    }
  },
);
