# Third-party components

Tend itself is under the [PolyForm Shield License 1.0.0](LICENSE.md). Upstream components retain their own copyrights and licenses; Tend does not claim ownership of them. Preserve their license files and notices when distributing a build. `package-lock.json` pins the installed dependency graph.

| Component                                 | License                                                      | Use                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IronCalc wasm                             | MIT or Apache-2.0, installed package and upstream repository | Deterministic calculations, workbook serialization, and engine undo                                                                                                              |
| IronCalc workbook                         | Upstream MIT or Apache-2.0                                   | Earlier UI dependency remains pinned, but is no longer imported or rendered                                                                                                      |
| PostgreSQL                                | PostgreSQL License                                           | Where the books are kept. Not part of this repository: fetched on the first start from the npm packages of `@embedded-postgres` (MIT), which carry it and the libraries it needs |
| React / React DOM                         | MIT                                                          | Application UI                                                                                                                                                                   |
| Next.js                                   | MIT                                                          | App Router, frontend development and production serving                                                                                                                          |
| Tailwind CSS / Tailwind PostCSS / PostCSS | MIT                                                          | CSS compilation and authored interface utilities                                                                                                                                 |
| Hanken Grotesk, Literata                  | SIL Open Font License 1.1                                    | Interface and grid type, and the front page's headings; self-hosted through next/font/google                                                                                     |
| bussin ui                                 | MIT, SankrityaT                                              | Interface components, copied into `src/components` and `src/lib`                                                                                                                 |
| Geist Mono                                | SIL Open Font License 1.1                                    | Cell references and formulas; self-hosted through next/font/google. Geist Sans is no longer loaded; its license text remains in public/licenses/Geist-OFL.txt                    |
| Better Auth                               | MIT                                                          | Session and email/password authentication                                                                                                                                        |
| Express                                   | MIT                                                          | Local HTTP API                                                                                                                                                                   |
| node-postgres                             | MIT                                                          | PostgreSQL client                                                                                                                                                                |
| ExcelJS                                   | MIT                                                          | XLSX/CSV conversion                                                                                                                                                              |
| JSZip                                     | MIT or GPLv3, using MIT option                               | Workbook-package inspection                                                                                                                                                      |
| Zod                                       | MIT                                                          | Input/output schemas                                                                                                                                                             |
| OpenAI Node SDK                           | Apache-2.0                                                   | Optional server-side model calls; model service has separate terms/costs                                                                                                         |
| i18next / react-i18next                   | MIT                                                          | Retained earlier widget dependencies, not the authored grid's interface                                                                                                          |
| Lucide                                    | ISC                                                          | Interface icons inside Tend-authored controls                                                                                                                                    |
| Vite / TypeScript / tsx                   | MIT / Apache-2.0 / MIT                                       | Isolated component/legacy frozen-app testing, typechecking, server development                                                                                                   |
| Playwright                                | Apache-2.0                                                   | Browser verification                                                                                                                                                             |
| ESLint / Prettier                         | MIT                                                          | Linting and formatting                                                                                                                                                           |

Primary repositories and licensing references:

- https://github.com/ironcalc/IronCalc
- https://www.postgresql.org/about/licence/
- https://github.com/exceljs/exceljs
- https://github.com/Stuk/jszip
- https://github.com/openai/openai-node
- https://github.com/leinelissen/embedded-postgres
- https://github.com/better-auth/better-auth

## Changed on the way in

- `@ironcalc/workbook` is pinned to 0.8.3 and `@ironcalc/wasm` to 0.8.4. The wasm 0.8.3 npm package leaves out a file it needs and does not load.
- ExcelJS's `uuid` is overridden to the CommonJS-compatible patched 11.1.1 (https://github.com/advisories/GHSA-w5hq-g745-h8pq), and its `unzipper` to 0.12.5.
- TypeScript is pinned to 5.9.3, which react-i18next's peer range asks for.

Square, Stripe, QuickBooks, Plaid, OpenAI, Claude and the other names and marks shown in Tend belong to their owners. Tend is not part of any of them.
