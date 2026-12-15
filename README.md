# boxcheck

**100% local DOM geometry, CSS cascade, and layout-collision oracle (CLI + MCP) so coding agents stop shipping broken mobile UIs. Speaks raw CDP over Node 24 WebSocket with zero runtime dependencies.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node >=24](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20(raw%20CDP)-informational.svg)](#architecture)

[![Watch the Boxcheck walkthrough on YouTube](https://github.com/flipcyde101/boxcheck/releases/download/v0.1.0/boxcheck-poster.png)](https://youtu.be/Vs3uRK4E6Nw)

[Watch the full walkthrough on YouTube](https://youtu.be/Vs3uRK4E6Nw) to see why the same pricing page passes at 1440 pixels and flags seven issues at 390 pixels. For a quick preview, [watch the 15-second demo (MP4)](https://github.com/flipcyde101/boxcheck/releases/download/v0.1.0/boxcheck-demo.mp4).

![boxcheck visual collision report and mobile defect breakdown](./docs/hero-collision-report.png)

## The problem

A coding agent changes your CSS and says the page looks good. It cannot actually see the page. Screenshots cost thousands of tokens each and vision models still miss a button that is 4 pixels off screen or a cookie banner sitting on top of the checkout button.

boxcheck loads the page in local headless Chrome, measures DOM boxes at each viewport, and returns a short JSON list of layout defects with CSS rules to inspect. [Visual diagnostics](#visual-diagnostics) adds exact hit points and optional before and after images for covered controls and text.

---

## 30-second quick start: catch mobile layout bugs locally

```bash
npx boxcheck --demo --json --out ./boxcheck-report.html
```

Spins up a built-in responsive SaaS pricing page (0 defects on `1440x900` desktop, mobile collisions on `390x844`), audits it in local headless Chrome via raw CDP, prints compact deterministic collision JSON with winning CSS rules, and writes a self-contained visual SVG/PNG overlay report to `./boxcheck-report.html`.

Real output without `--json` (Windows 11, Node 24, local Chrome; the port and timing change per run). The page is a built-in fixture with deliberate mobile bugs; the measurements are real. The page fixes its own line heights and button fonts, so Windows, macOS and Linux report the same seven defects:

```text
boxcheck · http://127.0.0.1:55830/ (390x844, 1440x900) · 1793ms · 7 defect(s)
  [390x844] 7 issue(s):
    • OVERLAP      button.nav-cta ∩ h1.hero-title (4536px²) | line 89 (.nav-cta { position: absolute; left: 16px; top: 52px })
    • H_OVERFLOW   div.pricing-grid (+72px) | line 102 (.pricing-grid { width: 438px; grid-template-columns: repeat(3, 136px) })
    • TEXT_CLIPPED div.plan-card:nth-of-type(1) > button.upgrade-btn:nth-of-type(1) (-75px) | line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })
    • TEXT_CLIPPED div.plan-card:nth-of-type(2) > button.upgrade-btn:nth-of-type(1) (-53px) | line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })
    • TEXT_CLIPPED div.plan-card:nth-of-type(3) > button.upgrade-btn:nth-of-type(1) (-67px) | line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })
    • OFF_SCREEN   div.plan-card:nth-of-type(3) > button.upgrade-btn:nth-of-type(1) (+51px) | line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })
    • OCCLUDED     button.checkout-btn (blocked by div.cookie-banner) | line 115 (.cookie-banner { display: block; position: fixed; left: 0px })
  [1440x900] ✓ clean (21 elements)
```

With `--json` the same run printed 1,353 bytes covering all seven defects in five entries. JSON output is trimmed to stay inside a small token budget (1,750 characters, and at most 12 entries by default), so it is built to lose the least important detail first:

- Entries are listed most serious first: `OCCLUDED`, `OVERLAP`, `H_OVERFLOW`, `OFF_SCREEN`, then `TEXT_CLIPPED`. When the budget runs out, `"truncated": n` says how many defects were left out, and they are the least serious ones.
- Single elements that hit the same defect in the same viewport because of the same `winning_css` rule become one entry with a `count`. `el` and the measurement are those of the worst element. The three clipped buttons above are one entry with `"count": 3`.

Line numbers in `winning_css` are file lines. For a rule in an inline `<style>` block that is the line in the HTML document as served; for a linked stylesheet it is the line in that CSS file. A `<style>` block inserted by script has no file position, so it reads `style block line N`.

## Visual diagnostics

To find out what received a control's center hit, run `boxcheck audit http://localhost:3000 --vp mobile --diagnostics --json`. Omit `--json` for a terminal explanation. This mode sends no clicks and saves no images. Use only pages you have permission to inspect.

### Reproduce a blocked button and its repair offline

From a checkout with the existing development dependencies, use Node 24+, a local Chromium browser and permission to run a temporary headless profile, bind loopback and write to two fresh directories. The demo serves only the built-in fixture and closes its server after each run.

```bash
npm run build
node dist/cli.js --demo --overlay blocked --vp 390x480 --images .boxcheck/before --json
node dist/cli.js --demo --overlay repaired --vp 390x480 --compare .boxcheck/before --images .boxcheck/after --json --fail-on-defects
```

The first run finds one `OCCLUDED` control. At **(195, 322.75)** the browser hits `div#message` inside `aside#toast`. The parent's computed `position: fixed` and `z-index: 40` are clues to check its placement. The repaired fixture moves the notice below the control. The second run finds zero defects and hits `button#export` at **(195, 336.75)**.

Open `56ea41e4ddb8a499.png` in each directory. The solid outline follows the target, the dashed outline marks the hit element, and the dotted outline marks the relevant ancestor. A reticle marks the measured point. The caption labels the outcome in words. Each image keeps the viewport at its original size above the caption. Add `--out report.html` outside the image directories for the full collision report with the same markers.

### Use the result in an agent

Read `defects[].diagnostic` for each reported occlusion. This excerpt shows the key fields from the first run.

```json
{
  "id": "56ea41e4ddb8a499",
  "probe": "click",
  "point": { "x": 195, "y": 322.75 },
  "blocker": { "selector": "div#message" },
  "parent": { "selector": "aside#toast" },
  "in_stack": true,
  "constraint": { "source": "parent", "property": "position", "value": "fixed" }
}
```

- `point` uses viewport CSS pixels from the top left, before rounding. The full diagnostic includes the target rectangle, the actual `elementFromPoint` hit, computed CSS, and a tentative `hint`. A `text` probe distinguishes covered text from a control. For text, `occluded_by` can name the painted layer while `blocker` names its hit child.
- `parent` favors a positioned or stacking ancestor on the blocker's branch. If the target is absent from `elementsFromPoint` and its center falls outside an overflow boundary, inspect `clip` on the target's branch first. Computed values alone cannot prove which declaration caused a failure. A changing layout can move between sampling and screenshot capture.
- `--images` implies diagnostics. To compare your own fixes, replace each `--demo --overlay …` with `audit http://localhost:3000`. Choose the prior directory for the same logical page. The v1 `manifest.json` matches by viewport, generated selector and probe, independent of URL, blocker, order or position. Use stable unique IDs where possible. A reused selector can refer to different content after a redesign.
- A fresh hit on the target or its descendant yields `clear` at its **current** center. A repeat failure remains `blocked`, even with another blocker. A missing viewport, changed selector, ambiguous match or inconclusive hit yields `unverified` and no stale PNG. Check `previous`, `status`, `file` or `reason` in `checks[]`. A clear center only confirms hit testing. It does not exercise event handlers.
- The CLI limits image checks to `--max-defects` (default 12, maximum 100). `visual.omitted` counts summaries left out of compact output. Read the manifest for the full saved set. If the manifest has `truncated`, recapture with fewer viewports or a higher limit before comparing. `--fail-on-defects` exits 1 for defects or incomplete comparisons. For a missing browser use `--chrome-path`. For a failed capture or occupied directory retry in a fresh location. Boxcheck preserves existing image files and writes the manifest last.

**Privacy.** Only `--images` and `--out` request screenshots. Screenshots contain visible page content. Selectors and CSS can also contain sensitive values. Keep artifacts private. Diagnostic reports omit URL queries and fragments, and the image manifest excludes page text, URLs and raw screenshots. Ordinary page loading can still request resources from the site's servers.

## Install

| How | Command |
|---|---|
| Run without installing | `npx boxcheck --demo` |
| Add to a project | `npm install --save-dev boxcheck` |
| Install globally | `npm install -g boxcheck` |
| From source | `git clone https://github.com/flipcyde101/boxcheck && cd boxcheck && npm ci && npm run build && node dist/cli.js --help` |

Needs Node 24 or newer and a local Chrome, Edge or Chromium. boxcheck finds the browser itself; use `--chrome-path` to point at a specific one or `--cdp-url` to attach to a browser that is already running. It starts Chrome headless with a temporary profile, so it does not touch your own browser session.

---

## More commands

```bash
# Audit mobile + desktop viewports
npx boxcheck audit http://localhost:3000 --vp 390x844,1440x900 --json

# Generate visual SVG/PNG collision overlay report
npx boxcheck audit http://localhost:3000 --vp 390x844 --out ./report.html

# Save lightweight git-committable JSON geometry baselines (.boxcheck/baselines/)
npx boxcheck snap http://localhost:3000

# Diff live geometry against baseline (flags unintended >2px shifts/resizes)
npx boxcheck diff http://localhost:3000 --fail-on-defects
```

---

## Connect to Your Coding Agent (Stdio MCP)

`boxcheck mcp` exposes three lean tools (`boxcheck_audit`, `boxcheck_snap`, `boxcheck_diff`) returning compact deterministic JSON instead of giant accessibility tree dumps.

Pass `{"url":"http://localhost:3000","viewports":"390x480","diagnostics":true}` to `boxcheck_audit` for hit evidence. The audit tool never saves images or reads comparison directories. It keeps the 1,750-character response budget and 50-entry ceiling. Inspect `shortened` on an oversized entry and `truncated` for omitted defects. Measured points remain separate even when they share a CSS rule.

### Antigravity / Cursor / Claude Code / Codex / OpenCode

```json
{
  "mcpServers": {
    "boxcheck": {
      "command": "npx",
      "args": ["-y", "boxcheck", "mcp"]
    }
  }
}
```

---

## What `boxcheck` Detects (with Built-In False-Positive Shield)

| Defect Kind | Deterministic Condition | False-Positive Shield |
|---|---|---|
| `OVERLAP` | Non-ancestor content/interactive siblings intersect `>=4px` on both axes (`>=24px²`) | Ignores ancestor-descendant pairs, `pointer-events: none`, `aria-hidden`, `inert`, `sticky`/`fixed` layers, small corner badges, `<4px` subpixel jitter |
| `H_OVERFLOW` | Page `scrollWidth > clientWidth` + protruding elements past viewport edge | Skips intentional `overflow-x: auto/scroll/hidden` containers and their scrollable children; deduplicates ancestor/descendant chains |
| `TEXT_CLIPPED` | Text exceeds `overflow: hidden/clip` box by `>=6px` | Ignores intentional `text-overflow: ellipsis` and `-webkit-line-clamp` truncation |
| `OFF_SCREEN` | Visible interactive element pushed `>50%` outside horizontal viewport | Ignores elements inside horizontal scroll containers, clipped/hidden/zero-opacity nodes |
| `OCCLUDED` | A control whose centre `elementFromPoint(cx, cy)` hits an unrelated blocker, or readable text whose centre is painted over by an unrelated `fixed`/`sticky` layer | Ignores self, descendants, ancestors, and elements clipped out by scroll ancestors. For text it also ignores see-through and click-through layers, dialogs, menus, listboxes and tooltips, and text that can be scrolled clear of the layer; a covered container is not reported again when its covered child already is |

For up to 12 defects per viewport, Boxcheck uses CDP `CSS.getMatchedStylesForNode` to suggest a matching layout rule in `winning_css`. Compare that rule with measured geometry and computed CSS before choosing a fix.

---

## Honest Comparison

| Feature | `boxcheck` | Playwright MCP | `agent-browser` | Chromatic / Percy |
|---|---|---|---|---|
| **Install & Footprint** | Under 70 kB tarball, **0 runtime deps**, uses system Chrome/Edge | Heavy browser bundle | Node + browser | Paid cloud SaaS + CI |
| **Output size per layout check** | Compact JSON capped for small agent context budgets | Large a11y trees / PNGs | Navigation-focused refs | N/A (human PR review) |
| **Deterministic overlap / overflow / occlusion math + `winning_css`** | **Yes** | No | No | Pixel diff only |
| **Git-committable JSON geometry baselines** | **Yes** (tiny `.json`) | No | No | Cloud PNG storage |
| **Where competitors win** | (Chromium-only layout oracle) | Full interactive clicking, form filling, E2E scripting | Multi-step web navigation | Cross-browser Safari/Firefox cloud visual approval workflows |

---

## Architecture

```mermaid
flowchart LR
    Agent["Coding Agent / CLI\n(Antigravity · Claude Code · Codex · Cursor)"] -->|"CLI or Stdio MCP"| Core["boxcheck\n0 runtime deps · Node 24"]
    Core -->|"Raw CDP over native WebSocket"| Chrome["Headless Chrome / Edge / Chromium\n(isolated temp profile, auto-cleaned)"]
    Chrome -->|"Rects + Computed Styles + elementFromPoint"| Detector["Deterministic Collision Math\n+ False-Positive Shield"]
    Chrome -->|"CSS.getMatchedStylesForNode"| Cascade["Winning CSS Attribution"]
    Detector --> Output["Compact JSON · Baselines · SVG/PNG Overlay"]
    Cascade --> Output
```

---

## Local Agent Reliability Suite

- **[kvdiff](https://github.com/flipcyde101/kvdiff)**: Zero-code local proxy that pinpoints the exact UTF-8 byte breaking your LLM prompt cache (`Anthropic`, `OpenAI`, `Gemini/Antigravity`, `llama.cpp`/vLLM).
- **boxcheck** *(this repo)*: Local DOM geometry & CSS collision oracle (CLI + MCP).

## Changelog

See [CHANGELOG.md](./CHANGELOG.md).

## License

[MIT](./LICENSE)
