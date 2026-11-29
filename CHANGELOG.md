# Changelog

All notable changes to boxcheck are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[Unreleased]: https://github.com/flipcyde101/boxcheck/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/flipcyde101/boxcheck/releases/tag/v0.1.1
[0.1.0]: https://github.com/flipcyde101/boxcheck/releases/tag/v0.1.0
