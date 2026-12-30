# Cross-browser spreadsheet check

## September 15 compact-workspace rerun

The compact Cost table and new document wrapper were inspected at 1440, 768, and 390px. Its natural height, 48px rows, 13px numeric values, horizontal total/header alignment, Format disclosure and raw-workbook fallback passed the focused tests. The frozen real-app integration suite passed all 11 tests after the raw wrapper received a definite flex height.

The exact WebKit script below initially caught a resize-delivery warning from the Composer textarea changing its own height inside its ResizeObserver callback. The owning workstream deferred that resize to a cancellable animation frame. A freshly compiled rerun then passed all seven checkpoints with `pageErrors: []`, unchanged first-save snapshot bytes, native internal/external clipboard, and 390px selection. No warning was filtered or ignored.

---

Verified September 12, 2026 against a frozen application build and isolated local API, using only installed browsers:

- Chromium 153.0.8010.12, revision 1243.
- WebKit 26.6, revision 2336 (an existing cached bundle).
- No Firefox binary was installed. No browser downloads were performed.

Both engines passed workbook opening, independent XLSX import, formula editing, Save, current-session undo/redo after Save, native range copying with relative formulas, column resizing, reload, original-file preservation, export, and 390px viewport selection. Desktop and narrow renders were inspected. Both also passed the bound repeated-formula save/undo case. No page errors were observed.

WebKit passed native external plain-text clipboard setup and paste. Chromium required explicit clipboard permission for that test-only setup; its granted-permission native clipboard regression is covered in the main test suite.

After the cost-table re-art-direction, WebKit 26.6 was rerun against a newly frozen build. Named work-package fields, actual code/name content, full-workbook mode switching, all prior save/undo/import/export checks, clipboard, and narrow selection passed with zero page errors. Chromium's 32-test combined sheet suite passed, including two new mapped-cost-table regressions. Desktop (1440px), tablet (768px), and narrow (390px) renders were inspected. The cost table's narrow toolbar uses two rows to avoid control overlap; monetary columns remain horizontally scrollable. Freeze/resize and multi-cell range mutation remain available in Workbook mode, with explicit guidance from the cost projection.

The pass exposed equivalent formula-table reserialization that incorrectly cleared undo history. Independent and bound save acknowledgments were fixed by the integration owner, with permanent regressions in `tests/sheet-integration.test.ts`.

```sh
node src/sheet/qa/webkit.mjs
TEND_QA_BROWSER=chromium node src/sheet/qa/webkit.mjs
node --import tsx --test --test-name-pattern='bound workbook Save|independently edited multi-formula' tests/sheet-integration.test.ts
```

The QA script discovers an existing WebKit bundle and supports `TEND_WEBKIT_EXECUTABLE` for an explicit installed path. It cleans up its fictional workspace, uploads, temporary build, and servers. These checks do not establish Firefox support, physical iOS-device behavior, full Excel compatibility, or general production readiness.
