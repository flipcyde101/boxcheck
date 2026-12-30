![boxcheck by CydeWork Labs. Find the layout break.](docs/cover.webp)

**The checkout button is on the page. Can someone tap it?** At 390 pixels wide, a cookie notice covers checkout and the third price runs off screen. Both screenshots use the same [sample page](src/demo/server.ts) at 390 × 844.

| Before | After a CSS change |
| --- | --- |
| ![Three plans squeezed into one row, with the last plan clipped and the cookie notice over checkout](docs/pricing-before.png) | ![Plans stacked vertically with visible prices, action labels and checkout](docs/pricing-after.png) |

boxcheck measures clipping, overflow and overlap in local Chrome and reports the affected elements and CSS rules. Here the fix stacks the plans and puts the notice back in normal document flow. The built-in demo keeps the broken layout so you can reproduce the findings.

<details>
<summary>Reproduce the second screenshot</summary>

Append this CSS to the demo page's style block in a local copy, or inject it in DevTools at the same viewport size. The change is manual.

```css
@media (max-width: 480px) {
  .nav-cta { position: static; width: auto; }
  .hero-section { padding-top: 24px; }
  .hero-title { margin-top: 0; height: auto; }
  .hero-sub { height: auto; }
  .pricing-grid { width: auto; grid-template-columns: 1fr; }
  .plan-card { display: grid; grid-template-columns: 95px 1fr; gap: 4px; padding: 14px; align-items: center; }
  .plan-card h3, .price { margin: 0; }
  .upgrade-btn { grid-column: 2; grid-row: 1 / 3; width: auto; white-space: normal; overflow: visible; }
  .checkout-bar { margin-top: 0; }
  .cookie-banner { position: static; height: auto; }
}
```

</details>

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node >=24](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20(raw%20CDP)-informational.svg)](#architecture)

[![Watch the Boxcheck walkthrough on YouTube](https://github.com/flipcyde101/boxcheck/releases/download/v0.1.0/boxcheck-poster.png)](https://youtu.be/Vs3uRK4E6Nw)

[Watch the full walkthrough on YouTube](https://youtu.be/Vs3uRK4E6Nw) to see why the same pricing page passes at 1440 pixels and flags seven issues at 390 pixels. For a quick preview, [watch the 15-second demo (MP4)](https://github.com/flipcyde101/boxcheck/releases/download/v0.1.0/boxcheck-demo.mp4).

![boxcheck visual collision report and mobile defect breakdown](./docs/hero-collision-report.png)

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

Each defect is enriched via CDP `CSS.getMatchedStylesForNode` with the exact deduplicated `winning_css` rule so your coding agent fixes the root CSS line directly.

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
