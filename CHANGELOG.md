# Changelog

All notable changes to boxcheck are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Blocked controls show the center hit point on the screenshot and both selectors underneath. The terminal, compact JSON and MCP also report the tested coordinates. Covered text retains its existing classification.
- Horizontal overflow findings now include the direct parent selector and its content width when available. The HTML report scales screenshots and overlays together on narrow screens.

## [0.1.2] - 2026-12-05

### Added
- `boxcheck --version` and `-v` print the version. They used to fail with "Unknown command".
- `OCCLUDED` now also covers readable text, not only controls: an element with text of its own whose centre is painted over by an unrelated `position: fixed` or `sticky` layer. In 0.1.1 a cookie banner sitting on a pricing card reported a clean page. Not reported: text that can be scrolled clear of the layer, see-through or click-through layers, dialogs, menus, listboxes and tooltips, and a container whose covered child is already reported. The built-in demo is unaffected and still reports seven defects.

### Changed
- Compact JSON (`--json` and the MCP `boxcheck_audit` tool) lists the most serious defects first: `OCCLUDED`, `OVERLAP`, `H_OVERFLOW`, `OFF_SCREEN`, then `TEXT_CLIPPED`. The 1,750 character budget now cuts the least serious entries. In 0.1.1 it cut whichever defect was detected last, which on the demo was the checkout button under the cookie banner.
- Compact JSON merges single elements that hit the same defect in the same viewport from the same `winning_css` rule into one entry with a `count`; `el` and the measurement are those of the worst element. `truncated` counts defects not represented by any entry. The demo now reports all 7 defects in 5 entries (1,353 bytes, down from 1,662 with one defect missing).
- `--max-defects` limits entries after merging. The help text now says the character budget also applies.

### Fixed
- `winning_css` line numbers for inline `<style>` blocks are lines of the HTML file. They were counted from the `<style>` tag, so the number pointed at a different rule in the file. Linked stylesheets keep their own file line. A `<style>` block inserted by script is labelled `style block line N`.
- The built-in demo reports the same seven defects on Windows, macOS and Linux. It used to report six on macOS, without the covered checkout button, because the layout followed the system font's line heights. The page now sets its own line heights and button fonts and fixes the height of the two text blocks that wrap at phone widths. The Windows result is unchanged.
- The demo page's CSS was tightened so the reported file lines are the ones 0.1.1 printed: 89, 102, 106 and 115. They are now true lines of the served page; in 0.1.1 "line 89" was counted from the `<style>` tag.
- Closing the browser waits longer for Chrome to exit on Windows (up to 5 s after the forced kill, was 3 s) and keeps retrying the removal of its temporary profile for up to 20 s (was 1.8 s) while the folder is still locked. On a heavily loaded machine the killed browser's child processes keep the folder locked after the browser is gone (up to 13.5 s was measured), and the profile folder could be left behind. The removal returns at its first success, so the longer limit costs time only while the folder is locked.
- The error for a browser that exits before it is ready now names the browser that was launched, its path, its exit code and the end of its output. It used to read "Headless Chrome exited early (code 1002): " with nothing after the colon, even when the browser was Edge. When the browser prints nothing on Windows, the message adds a hint: Edge has been seen to exit this way when started by the SYSTEM account. The start-up timeout message names the browser and its path too.
- `npm test` on a machine with no browser gives one clear outcome. The tests that drive a real browser are skipped and the reason is printed once; when `CI` is set, one test fails with that reason. Before, every browser test failed separately with the same launch error.
- README states the tarball size as a ceiling the package meets (under 70 kB; this release packs to about 64 kB).

## [0.1.1] - 2026-11-30

### Changed
- README adds the problem statement, recorded demo output and install options.
- CLI help, the report title, the demo page and the package description no longer use em dashes. The demo still reports the same 7 defects.

### Added
- This changelog and a launch post draft (`docs/launch-draft.md`).

## [0.1.0] - 2026-11-21

First public release.

### Added
- `boxcheck audit`: measures DOM geometry in local headless Chrome over raw CDP and reports `OVERLAP`, `H_OVERFLOW`, `TEXT_CLIPPED`, `OFF_SCREEN` and `OCCLUDED` defects per viewport, each with the winning CSS rule.
- Compact JSON output sized for coding agents (`--json`, `--max-defects`) and a self-contained visual overlay report (`--out`).
- `boxcheck snap` and `boxcheck diff`: JSON geometry baselines and a pixel-threshold diff against them.
- `boxcheck mcp`: a stdio MCP server for coding agents.
- `--fail-on-defects` for CI, `--cdp-url` to attach to a running browser, `--chrome-path` to choose one.
- `boxcheck --demo`: audits a built-in page with deliberate mobile layout bugs.
- No runtime dependencies (Node 24 WebSocket and built-ins only).

[Unreleased]: https://github.com/flipcyde101/boxcheck/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/flipcyde101/boxcheck/releases/tag/v0.1.2
[0.1.1]: https://github.com/flipcyde101/boxcheck/releases/tag/v0.1.1
[0.1.0]: https://github.com/flipcyde101/boxcheck/releases/tag/v0.1.0
