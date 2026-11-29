# Launch post draft (not sent)

Status: DRAFT. Nothing here has been posted. Posting needs the owner's approval.

## Channel 1: Hacker News (Show HN)

**Title:** Show HN: Boxcheck - give coding agents layout measurements instead of screenshots

**Body:**

Coding agents are bad at checking their own front-end work. They cannot see the page, screenshots are expensive in tokens, and vision models miss small things like a button pushed 50 pixels off the right edge on mobile.

boxcheck takes a different route: measure, do not look. It opens the page in local headless Chrome, reads every element's box at each viewport, and reports concrete defects: two elements overlapping, horizontal overflow, clipped text, elements off screen, and clickable things covered by something else. Each defect names the CSS rule that caused it, so the agent knows what to change.

The JSON output is kept small (under about 500 tokens by default) so it fits in an agent loop. There is an MCP server for Claude Code, Codex and Cursor, a baseline and diff mode for catching unintended shifts, and an HTML overlay report for humans.

It talks to Chrome directly over the DevTools protocol using Node 24's built-in WebSocket, so there are no runtime dependencies and nothing leaves your machine.

`npx boxcheck --demo` audits a built-in page with seven deliberate mobile bugs.

Limits: it needs a local Chromium-based browser, it checks geometry rather than visual design, and Playwright or a visual-diff service is still the right tool for pixel-level regression testing.

Repo: https://github.com/flipcyde101/boxcheck (MIT)

## Channel 2: r/webdev or r/ClaudeAI (short form)

**Title:** A local tool that tells your coding agent which CSS rule broke the mobile layout

First three paragraphs plus the repo link.

## Channel 3: LinkedIn (portfolio angle)

An agent that cannot see the page should not be the one to say it looks fine. boxcheck gives agents exact layout measurements and the CSS rule behind each defect, locally and in a few hundred tokens. Open source, MIT: https://github.com/flipcyde101/boxcheck

## Before posting

- Merge the release-polish PR so the README matches the post.
- Be available for a few hours after posting to answer comments.
