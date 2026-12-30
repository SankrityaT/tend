# Spreadsheet quality checkpoint

## September 15 compact-workspace checkpoint

The Cost table now uses 48px rows, 12px field labels, 13px tabular values, one Format disclosure, and a natural-height grid. Its three-work-package fixture plus total occupies 331px including controls and footer. The raw Workbook mode retains a definite-height virtualized viewport and the full editing toolbar.

24 focused core/UI tests and 11 frozen-product integration tests passed in separate runs. The latter included the 30,000-cell fixture, 120 edits, and 240 scroll jumps. After correcting the integration owner's raw-workbook height chain, that workload completed in 49.4 seconds, including automation overhead. It rendered at most 390 grid cells; connected DOM nodes were 1,667 after each 40-edit block. Post-GC JavaScript heap grew from 5.22 MB to 6.31 MB, and WASM capacity reached 6.82 MB after 40 edits and stayed there. Concurrent test activity makes these timings unsuitable as a controlled comparison with earlier runs.

An intermediate unbounded parent had rendered more than 46,000 DOM nodes and timed out. The parent layout was corrected, and the same test passed without weakening its limits. The closed-import-dialog retention and aggregate DOM-counter caveats below still apply.

---

Measured September 12, 2026 using the compiled application and its real local API in an isolated test workspace. No model requests were made.

## Fixture and environment

- Chromium 153.0.8010.12 on macOS arm64, viewport 1440 × 1000.
- Original fictional XLSX: 1,000 rows × 30 columns, 30,000 populated cells, 1,000 simple `=C[row]*2` formulas, 105,419 bytes.
- 120 cell edits and 240 horizontal/vertical navigation jumps over 27.4 seconds.
- The dedicated API uses a test workspace override. These are spreadsheet/persistence measurements, not authentication load tests.

| Measurement                                       |              Observed |
| ------------------------------------------------- | --------------------: |
| Warm-engine import to rendered grid               |                826 ms |
| Cold page open to rendered grid                   |                831 ms |
| Navigation to observed DOM, median / p95          |           51 / 106 ms |
| Enter to observed recalculation, median / p95     |            38 / 74 ms |
| Maximum rendered grid cells                       |                   324 |
| Post-GC JavaScript heap, baseline / 120 edits     |        4.91 / 6.11 MB |
| WASM linear-buffer capacity, baseline / 120 edits |        6.36 / 6.82 MB |
| Connected DOM nodes after 40 / 80 / 120 edits     | 1,542 / 1,542 / 1,542 |
| Event listeners throughout the workload           |                   370 |

Timings include Playwright action/observation overhead. WASM capacity stabilized after 40 edits. JavaScript heap, WASM linear-buffer capacity, and native DOM memory are separate measures, not total process RSS. [Chrome heap measurement definitions](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#method-getHeapUsage)

The aggregate DOM counter increased from 1,382 to 2,021, then dropped to 1,477 after an ordinary Save/UI update. The detached-tree inspection found one closed import dialog, retaining 94 nodes, and no detached grid trees. A native-input control did not reproduce the same growth. The exact retention source remains unresolved; this is not a leak-free claim.

## Functional checks

32 sheet-related tests passed together after the cost-table redesign, including real API import/save/export, original-file byte preservation, source-cell protection, current-session undo/redo after Save, repeated formatting/save cycles, project-tab context, delayed engine initialization, native keyboard clipboard, Unicode/IME-event handling, multiline/literal text, rejected-input recovery, truthful unapplied-draft status, save shortcuts, browser Back protection, and the mapped cost table's sorting/filtering/copy and raw-workbook fallback.

## Cost-table redesign recheck

The later September 12 pass retained the same bounded raw-workbook fixture and exercised the new cost projection separately. The full 32-test run passed in 75.5 seconds. In that run, the 30,000-cell benchmark observed:

- Warm-engine import: 833 ms. Cold page open: 828 ms.
- 120 edits and 240 scroll jumps: 44.7 seconds, including automation overhead.
- Navigation median/p95: 109/119 ms. Enter-to-recalculation median/p95: 77/84 ms.
- Maximum rendered cells: 330. Connected nodes after each 40-edit block: 1,476.
- Post-GC JavaScript heap: 5.02 MB baseline, 6.09 MB after 120 edits.
- WASM buffer: 6.36 MB baseline, 6.82 MB after 40 edits, then stable.

These later timings were slower than the earlier checkpoint under a parallel test/development workload. They are observations, not a controlled attribution to a particular code change. The aggregate DOM counter still rose while connected nodes stayed bounded. The detached-tree inspection again found one closed import dialog retaining 94 nodes, with no detached grid trees. The unresolved-retention limitation above still applies.

```sh
npx eslint src/sheet tests/sheet*.test.ts
npm run typecheck
node --import tsx --test tests/sheet-core.test.ts tests/sheet-ui.test.ts tests/sheet-integration.test.ts
```

This exercises one fictional fixture at the published 30,000-cell boundary. It does not establish performance for arbitrary formulas, workbook features, devices, or concurrent tenants. Temporary builds and fictional uploaded test records were cleaned up.
