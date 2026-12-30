import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test, { after, before } from "node:test";
import { auth, migrateAuth } from "../server/auth.js";
import { appOrigin } from "../server/config.js";
import { requestScope } from "../server/context.js";
import { getState, migrate, pool } from "../server/store.js";

/**
 * An account is deleted by the person whose it is, with their password, and
 * nothing of theirs is left behind when they are told that it is gone.
 */

before(async () => {
  await migrate();
  await migrateAuth();
});
after(() => pool.end());

const call = (path: string, body: unknown, cookie = "") =>
  auth.handler(
    new Request(`${appOrigin}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: appOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
const count = async (sql: string, value: string) =>
  Number((await pool.query(sql, [value])).rows[0].count);
const there = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

test("deleting an account takes everything of theirs with it, and only with the password", async () => {
  const password = `${randomUUID()}-test`;
  const made = await call("/sign-up/email", {
    name: "Fictional owner",
    email: `qa-${randomUUID()}@example.invalid`,
    password,
  });
  assert.equal(made.status, 200);
  const { user } = (await made.json()) as { user: { id: string } };
  const cookie = made.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");

  // A workspace with a file in it, something remembered, and whose it is.
  const workspace = `ws-${user.id}`;
  await requestScope.run(
    { id: workspace, userId: user.id, sample: false },
    getState,
  );
  const file = randomUUID(),
    folder = resolve(".data/originals"),
    path = resolve(folder, file);
  await mkdir(folder, { recursive: true });
  await writeFile(path, "fictional");
  await pool.query(
    "INSERT INTO tend_originals(id,workspace_id,name,sha256,path,size_bytes) VALUES($1,$2,'books.csv',$3,$4,9)",
    [file, workspace, "0".repeat(64), path],
  );
  await pool.query(
    "INSERT INTO tend_user_memory(user_id,memory) VALUES($1,'[]')",
    [user.id],
  );
  await pool.query(
    "INSERT INTO tend_access(user_id,workspace_id,sample) VALUES($1,$2,false)",
    [user.id, workspace],
  );

  // Signed in a moment ago is not the same as having the password. A form
  // sent empty is how somebody would find that out.
  for (const body of [{}, { password: "" }, { password: "   " }]) {
    const empty = await call("/delete-user", body, cookie);
    assert.equal(empty.status, 400, JSON.stringify(body));
    assert.match(
      ((await empty.json()) as { message: string }).message,
      /password/,
    );
  }
  const guessed = await call(
    "/delete-user",
    { password: "not the password at all" },
    cookie,
  );
  assert.equal(guessed.status, 400);
  assert.equal(await there(path), true, "a wrong guess deletes nothing");
  assert.equal(
    await count("SELECT count(*) FROM tend_workspaces WHERE id=$1", workspace),
    1,
  );
  const stranger = await call("/delete-user", { password });
  assert.equal(stranger.status, 401, "nor does nobody in particular");

  const gone = await call("/delete-user", { password }, cookie);
  assert.equal(gone.status, 200);
  assert.equal(await there(path), false);
  for (const [sql, value] of [
    ["SELECT count(*) FROM tend_workspaces WHERE id=$1", workspace],
    ["SELECT count(*) FROM tend_originals WHERE workspace_id=$1", workspace],
    ["SELECT count(*) FROM tend_user_memory WHERE user_id=$1", user.id],
    ["SELECT count(*) FROM tend_access WHERE user_id=$1", user.id],
    ['SELECT count(*) FROM "user" WHERE id=$1', user.id],
    ['SELECT count(*) FROM session WHERE "userId"=$1', user.id],
    ['SELECT count(*) FROM account WHERE "userId"=$1', user.id],
  ])
    assert.equal(await count(sql, value), 0, sql);
});
