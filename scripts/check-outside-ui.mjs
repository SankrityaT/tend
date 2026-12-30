/**
 * Tend in somebody's own AI, from the window that connects it to the yes that
 * changes the sheet, with the cards a chat would show on the way. The person is made up and deleted at the end. The AI is the official MCP
 * client, so no model is asked anything.
 *
 *   node scripts/check-outside-ui.mjs http://127.0.0.1:5173 [folder for pictures]
 *
 * It needs a server with real accounts, so not one with TEND_WORKSPACE_ID.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:5173",
  out = process.argv[3];
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.TEND_TEST_BROWSER || undefined,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = await context.newPage();
page.setDefaultTimeout(12_000);
const wrong = [],
  password = `${randomUUID()}-test`;
page.on("pageerror", (e) => wrong.push(e.message));
const picture = async (name, of = page) =>
  out && of.screenshot({ path: `${out}/${name}.png` });
const button = (name) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const cell = (name) =>
  page.getByRole("gridcell", { name: new RegExp(`^${name}`) }).first();
const address = page.getByLabel("Cell or range address", { exact: true });
async function type(ref, text) {
  await address.fill(ref);
  await address.press("Enter");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}
/** The page an MCP app is shown in, as a chat would, and what it is told. */
const host = (theme) => `<!doctype html><meta charset="utf-8">
<body style="margin:0;background:${theme === "dark" ? "#1c1b1a" : "#fff"}">
<iframe id="card" sandbox="allow-scripts" style="border:0;width:100%;height:120px"></iframe>
<script>
const frame=document.getElementById("card");window.asked=[];
addEventListener("message",async(e)=>{const m=e.data;if(!m||m.jsonrpc!=="2.0")return;
 const say=(x)=>frame.contentWindow.postMessage({jsonrpc:"2.0",...x},"*");
 if(m.method==="ui/initialize")say({id:m.id,result:{protocolVersion:"2026-01-26",hostInfo:{name:"check",version:"1"},hostCapabilities:{},hostContext:{theme:${JSON.stringify(theme)}}}});
 if(m.method==="ui/notifications/initialized")say({method:"ui/notifications/tool-result",params:window.result});
 if(m.method==="ui/notifications/size-changed")frame.style.height=m.params.height+"px";
 if(m.method==="tools/call"){window.asked.push(m.params);say({id:m.id,result:await window.callTool(m.params)});}
});
</script>`;
async function chat(result, html, name, { theme = "light", width = 560 } = {}) {
  const other = await browser.newPage({
    viewport: { width, height: 700 },
    colorScheme: theme,
  });
  other.on("pageerror", (e) => wrong.push(`card: ${e.message}`));
  await other.exposeFunction("callTool", (params) => answers(params));
  await other.route("https://chat.example/", (route) =>
    route.fulfill({ contentType: "text/html", body: host(theme) }),
  );
  await other.goto("https://chat.example/");
  await other.evaluate(
    ([result, html]) => {
      window.result = result;
      document.getElementById("card").srcdoc = html;
    },
    [result, html],
  );
  const frame = other.frameLocator("#card");
  await frame.locator(".card-title").waitFor();
  await other.waitForTimeout(200);
  if (out)
    await other.locator("#card").screenshot({ path: `${out}/${name}.png` });
  return { page: other, frame };
}

let client, answers;
try {
  await page.goto(`${base}/sign-up`);
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await page.getByLabel("Full name").fill("Ana Fictional");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`qa-${randomUUID()}@example.invalid`);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await button("Create account").click();
  await button("Share").waitFor();
  await page.goto(`${base}/#sheet`);
  await page.reload();
  await address.waitFor();
  const rows = [
    ["Date", "Who", "Amount", "Paid"],
    ["2026-12-02", "Whitmore Hotel", "480", "Yes"],
    ["2026-12-09", "Quay Street Deli", "75", "No"],
    ["2026-12-16", "The Old Mill", "96.5", "No"],
  ];
  for (const [r, row] of rows.entries())
    for (const [c, text] of row.entries())
      await type(`${"ABCD"[c]}${r + 1}`, text);

  // Asked for in so many words, and it opens over the sheet.
  const open = page.getByRole("button", { name: /^(Ask|Open) Fin/ });
  const message = page.getByRole("textbox", { name: "Message" });
  if (!(await message.isVisible())) await open.first().click();
  await message.fill("use Tend in Claude");
  await message.press("Enter");
  const window_ = page.getByRole("dialog", { name: "Use Tend in your AI" });
  await window_.getByText("Nothing is connected yet").waitFor();
  await picture("1-window");
  // Nothing is offered that couldn't work on somebody's own computer.
  await window_.getByRole("button", { name: "ChatGPT" }).click();
  await window_
    .getByText(/can’t reach a Tend that only runs on yours/)
    .waitFor();
  assert.equal(await window_.locator("pre").count(), 0);
  await window_.getByRole("button", { name: "Claude Code" }).click();
  await window_
    .getByRole("button", { name: "Make key for Claude Code" })
    .click();
  await window_.getByRole("button", { name: "Copy" }).click();
  const command = await page.evaluate(() => navigator.clipboard.readText());
  await picture("2-key");
  const [, url] = command.match(/--transport http tend (\S+)/),
    [, key] = command.match(/Bearer (tend_[\w-]+)"/);
  assert.equal(url, `${new URL(base).origin}/mcp`);

  client = new Client(
    { name: "check", version: "1" },
    {
      capabilities: {
        extensions: {
          "io.modelcontextprotocol/ui": {
            mimeTypes: ["text/html;profile=mcp-app"],
          },
        },
      },
    },
  );
  // The very address that was copied, through the web server.
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  );
  await page.keyboard.press("Escape");
  const ask = (name, args = {}) => client.callTool({ name, arguments: args });
  const owed = await ask("total_up", {
    sheet: "Sheet1",
    where: [{ column: "Paid", op: "=", value: "No" }],
    group_by: "Who",
    measures: [{ column: "Amount", fn: "sum" }],
  });
  assert.ok(!owed.isError, owed.content[0].text);
  const made = await ask("suggest_rows", {
    sheet: "Sheet1",
    rows: [
      {
        Date: "2026-12-29",
        Who: "Harbour Rowing Club",
        Amount: "50",
        Paid: "No",
      },
    ],
    title: "Add the rowing club’s order",
    why: "You said the rowing club ordered for 50 and hasn’t paid.",
  });
  assert.ok(!made.isError, made.content[0].text);

  // It is there without anybody reloading, under the name of who made it.
  const turn = page
    .locator(".chat-turn", { hasText: "From outside Tend" })
    .first();
  await turn.getByText("Claude Code").first().waitFor();
  await turn.getByText("Add the rowing club’s order").first().waitFor();
  await picture("3-in-tend");
  assert.equal(await cell("B5, Harbour").count(), 0);
  await turn.getByRole("button", { name: "Apply changes" }).first().click();
  await cell("B5, Harbour Rowing Club").waitFor();
  await picture("4-said-yes");

  // And on the card, where the chat can show one.
  const { tools } = await client.listTools();
  const { contents } = await client.readResource({
    uri: tools.find((one) => one.name === "suggest_changes")._meta.ui
      .resourceUri,
  });
  const html = contents[0].text;
  await chat(owed, html, "5-card-table");
  const wrongs = await ask("check_for_mistakes");
  await chat(wrongs, html, "6-card-mistakes", { theme: "dark" });
  const second = await ask("suggest_changes", {
    title: "Total what is owed",
    why: "You asked what you are owed, so this keeps it in the sheet.",
    changes: [
      { cell: "Sheet1!F1", content: "Owed" },
      { cell: "Sheet1!F2", content: '=SUMIFS(C2:C50,D2:D50,"No")' },
    ],
    because_of: ["Sheet1!A1:D5"],
  });
  assert.ok(!second.isError, second.content[0].text);
  await chat(second, html, "7-card-dark", { theme: "dark", width: 340 });
  // One on somebody's own computer is given no button, only the way there.
  const card = await chat(second, html, "8-card");
  await card.frame.getByText("Say yes in Tend").waitFor();
  assert.equal(
    await card.frame.getByRole("button", { name: "Yes, change it" }).count(),
    0,
  );
  // Where there is one, it says what it was handed and shows what came back.
  answers = async ({ name, arguments: said }) => {
    assert.equal(name, "decide_suggestion");
    assert.deepEqual(said, {
      id: second.structuredContent.id,
      code: "made-up",
      yes: true,
    });
    return {
      content: [],
      structuredContent: { ...second.structuredContent, status: "yes" },
    };
  };
  const pressed = await chat(
    { ...second, _meta: { "tend/code": "made-up" } },
    html,
    "9-card-button",
  );
  await pressed.frame.getByRole("button", { name: "Yes, change it" }).click();
  await pressed.frame.getByText("Saved to your workbook.").waitFor();
  if (out)
    await pressed.page
      .locator("#card")
      .screenshot({ path: `${out}/9-card-yes.png` });
  // That was only the look of it. The yes itself is said in Tend.
  await page
    .locator(".chat-turn", { hasText: "Total what is owed" })
    .getByRole("button", { name: "Apply changes" })
    .click();
  // 75, 96.50 and 50, in the sheet that is open.
  await page
    .locator("#tend-cell-0-2-6")
    .getByText("221.5", { exact: true })
    .waitFor();
  await picture("10-from-the-card");

  // An AI that signs in brings them to a page that says who is asking.
  let registered;
  for (;;) {
    const answer = await fetch(`${base}/api/auth/oauth2/register`, {
      method: "POST",
      headers: {
        Origin: new URL(base).origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_name: "Example chat",
        redirect_uris: ["https://chat.example/callback"],
        token_endpoint_auth_method: "none",
        scope: "tend:read tend:suggest",
      }),
    });
    registered = await answer.json();
    if (answer.status !== 429) break;
    // Only a few are taken in a minute.
    await new Promise((go) => setTimeout(go, 5000));
  }
  const asking = await context.newPage();
  asking.on("pageerror", (e) => wrong.push(`connect: ${e.message}`));
  await asking.route("https://chat.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Back in the chat" }),
  );
  await asking.goto(
    `${base}/api/auth/oauth2/authorize?${new URLSearchParams({
      client_id: registered.client_id,
      redirect_uri: "https://chat.example/callback",
      scope: "tend:read tend:suggest",
      resource: url,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    })}`,
  );
  await asking
    .getByText("Example chat")
    .first()
    .waitFor()
    .catch(async (e) => {
      await picture("stopped-asking", asking);
      throw new Error(`${asking.url()}: ${await asking.innerText("body")}`, {
        cause: e,
      });
    });
  await picture("13-asking", asking);
  await asking.getByRole("button", { name: "Allow" }).click();
  await asking.getByText("Back in the chat").waitFor();
  assert.ok(new URL(asking.url()).searchParams.get("code"));
  await asking.close();

  // Disconnected, it is shut out at once.
  await message.fill("connect Claude");
  await message.press("Enter");
  await window_.getByText("2 suggestions").waitFor();
  await picture("11-connected");
  await window_
    .getByRole("button", { name: "Disconnect", exact: true })
    .click();
  await window_.getByRole("button", { name: "Disconnect Claude Code" }).click();
  await window_.getByText("Nothing is connected yet").waitFor();
  await assert.rejects(ask("look_around"));
  await page.setViewportSize({ width: 390, height: 844 });
  await picture("12-phone");
  assert.deepEqual(wrong, []);
  console.log("Tend works from somebody’s own AI, and only a person says yes.");
} catch (e) {
  await picture("stopped").catch(() => {});
  throw e;
} finally {
  const status = await page
    .evaluate(
      async (password) =>
        (
          await fetch("/api/auth/delete-user", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password }),
          })
        ).status,
      password,
    )
    .catch(() => "no answer");
  if (status !== 200)
    console.error(`The made-up account is still there: ${status}`);
  await browser.close();
}
