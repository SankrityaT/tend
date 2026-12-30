# Tend

**Know where your money went. No accounting needed.**

Tend is a spreadsheet for a small business, with agents that check it. Bring the workbook you already keep. Tend can fill it from Square, Stripe, QuickBooks and your bank, and answers your money questions in plain words, showing the cells it looked at. Nothing changes until you say yes.

It runs on your own computer, and your books stay there.

![A sample café's books in Tend, with an agent answering a question beside the sheet](docs/tend.png)

## Set it up

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.13 or newer. Nothing else: Tend brings its own database.

```sh
git clone https://github.com/SankrityaT/tend.git
cd tend
npm install
npm start
```

The first start takes a few minutes. When it says **Tend is ready**, open http://127.0.0.1:5173. Make an account, which stays on your computer, or explore the sample workbook.

- **Stop it** with Ctrl+C. **Start it again** with `npm start`.
- **Get the newest version:** make a backup first, then `git pull`, `npm install` and `npm start`.
- **Make a backup:** stop Tend, then `npm run backup`. It goes in `.data/backups`. Keep another copy off this computer.
- **Your books are in the `.data` folder.** Deleting it deletes them.

It runs on Windows, macOS and Linux. After every change, GitHub sets it up from nothing on all of them. If it stops on yours, open an issue and paste what it said.

## Turn on the rest

Without any keys the sheet works in full, and Tend checks totals and formulas itself. For more, copy `.env.example` to `.env`, fill in what you want and start Tend again.

| For this                                               | You need                                                         | What it means                                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Asking in your own words, and agents that do the work  | `OPENAI_API_KEY`                                                 | OpenAI charges you for it, and sees the parts of your sheet a question needs.         |
| Connecting Square, Stripe and QuickBooks by signing in | `COMPOSIO_API_KEY`, free at [composio.dev](https://composio.dev) | What those accounts send passes through Composio, which may keep it for up to a year. |
| Connecting Square or Stripe without Composio           | A read-only key of your own, pasted into Tend                    | It goes straight between them and your computer.                                      |
| Connecting your bank                                   | Your own keys from [Plaid](https://plaid.com)                    | You sign in on Plaid's page. Tend never sees your bank password.                      |

## Use it from the AI you already have

Tend is an MCP server too. Open **Settings** in Tend, or say "use Tend in Claude", and copy the line it gives you into Claude Code, Cursor, VS Code or Codex. Then ask about your sheet from there. What it suggests waits in Tend for your yes.

Claude's website and ChatGPT can't reach a copy that is only on your computer.

## How finished is it?

It's new. Hundreds of tests run against the sheet, the agents' limits and everything around them. Still, be careful with these:

- **Square, Stripe, QuickBooks and banks** have been tried against made-up accounts that answer the way those companies' documents say. No real account has been connected yet. Check the first figures that come in.
- **Charts and pivot tables** in an Excel file don't come along. Tend tells you what it left behind.
- **Putting it online** for a team is described in [How Tend works](docs/how-it-works.md#online), and nobody has done it yet.
- **It isn't an accountant** and gives no tax advice.

If something is wrong, open an issue. Leave your real figures out of it.

## For developers

[How Tend works](docs/how-it-works.md) covers the parts, the limits and the reasons. In short: Next.js and React in front, Express and PostgreSQL behind, and [IronCalc](https://github.com/ironcalc/IronCalc) for the arithmetic, so a figure is always worked out by code and never by a model.

```sh
npm run db:up      # the database
npm run dev        # Tend, reloading as you work
npm test           # unit and server tests
npm run test:e2e   # the same things in a real browser
npm run typecheck
npm run lint
```

## Licence

Free to use, including for your business. You can read the code, change it and share it. You can't sell it, or offer anything that competes with it, even for free. That is the [PolyForm Shield License 1.0.0](LICENSE.md), and what it says is what counts. Because of that limit, Tend is "source available" and not "open source" in the strict sense.

What Tend is built on has licences of its own, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
