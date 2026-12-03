# AGENTS.md

Guidance for AI agents (and humans) working on this repo. Read it before changing anything.

## What this is

A browser checkers game (American rules) with online play between two friends. It's a **static site with no build step and no dependencies to install**: plain HTML, CSS and ES modules. The only external code is PeerJS (pinned, loaded from unpkg) and Google Fonts. It's hosted on GitHub Pages from `main` at https://pubec929.github.io/checkers/.

## Ground rules

- **Never deploy without being asked.** `git push` to `main` publishes the live site, because GitHub Pages builds automatically. Make changes locally, verify them, and let the user test before they decide to push.
- **Keep it build-free.** No npm, bundlers, frameworks or TypeScript. Node isn't installed on the dev machine.
- **Match the existing style:** 2-space indent, single quotes, semicolons, small focused functions, sparse comments that explain *why*.
- **Verify cheaply.** Run the rules tests, then check the specific thing you changed. The user prefers quick iteration over long test suites.

## Running and testing

```sh
python3 -m http.server 8000          # then open http://localhost:8000 (file:// won't load ES modules)
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m js/run-tests.js   # rules tests (macOS)
```

- The rules tests can also run in a browser at `/tests.html`. Add tests to `js/rules.test.js` for any rules or engine change.
- **Syntax-check a module:** `jsc -e "checkModuleSyntax(readFile('js/main.js'))"`.
- **Online play on one machine:** create a game in a normal window and open the invite link in a private window. The two need the internet, because PeerJS's public broker introduces the peers.
- **Browser automation:** if you need it, install Playwright into a scratch venv (`pip install playwright`, `PLAYWRIGHT_BROWSERS_PATH=<scratch>/pw playwright install chromium webkit`). Never install it system-wide. Click board squares by coordinates (pieces cover the cells), and find a cell via its `.num` label.

## Architecture

| File | Role |
| --- | --- |
| `js/rules.js` | Pure engine, no DOM. Squares are `0..31` (notation is `+1`); row 0 is the top. `dark` starts on squares 1-12 and moves first. Exports `newGame`, `legalMoves`, `applyMove`, `findMove`, `resign`, `replayGame`, `isValidState`. States are immutable, plain JSON. |
| `js/board.js` | `BoardView`: renders the board, handles click and drag input (pointer events), runs move animations (WAAPI). Talks to the app only through hooks (`onMove`, `onStep`, `onCrown`, …). |
| `js/main.js` | App controller: screens, local/host/guest flow, panels, result, rematch, replay, loading screen. The single `app` object holds all state. |
| `js/net.js` | PeerJS wrapper: `HostNet` and `GuestNet`, with heartbeat, reconnect and room ids `ckrs-<CODE>`. |
| `js/themes.js` | Board styles: picks one, persists it (`localStorage` key `ckrs-board`), names the sides. |
| `js/sound.js`, `js/fx.js` | Synthesized Web Audio sound effects; particle bursts and confetti. |
| `css/style.css` | All styling: design tokens, then board styles, then layout, components, loading screen. |

### Key invariants

- **The engine is the single source of truth.** Moves are validated by matching a path against `legalMoves()` (`findMove`). Never apply a move that didn't come from there.
- **The host is authoritative online.** The guest sends `{type:'move', path, ply}`. The host validates, applies, persists to `sessionStorage` (`ckrs-host`, so a refresh resumes), and broadcasts `{type:'sync', state, guestColor, rematch}`. The guest animates optimistically and reconciles against each sync (`handleSync`). If you change a message shape or meaning, bump `PROTOCOL` in `net.js`.
- **All visual work goes through `queue()`** in `main.js`, so animations never overlap. `refresh()` re-renders the panels and board interactivity from state. `app.gen` invalidates queued work after a teardown.
- **Replay is view-only.** `viewState()` returns the replayed position while a replay is open. Any new game must call `exitReplay({ render: false })` first.
- **Side names come from the theme.** Use `colorName(color)` from `themes.js`; the engine only knows `dark` and `light`.

## Styling notes

- **Board styles** are CSS-variable blocks: `[data-board="<id>"] { --sq-*, --wood-*, --pd-* (dark pieces), --pl-* (light pieces), --accent }`. To add a style, add a block in `style.css` and an entry in `THEMES`, and extend the regex in the inline `<head>` script in `index.html`. That script applies the style before first paint to avoid a flash, and its default (`walnut`) must match `DEFAULT` in `themes.js`.
- **Light and dark mode** only change UI tokens. The board and pieces look the same in both.
- **Reduced motion:** there's a global `prefers-reduced-motion` rule. Anything with a looping or hide-at-end animation needs an explicit static fallback; see `.dp` in the loading screen.

## Pitfalls we've already hit

- **CSS grid:** if some grid items have an explicit `grid-area` and others don't, the auto-placed ones flow around the explicit ones and the pattern shifts. Give every cell an explicit position.
- **Web fonts cause visible swaps:** `display=swap` re-renders text when Fraunces arrives. The loading title is hidden until the `fonts-ready` class is set; keep that pattern for anything shown before fonts load.
- **Cross-fading two layers flickers.** The loading screen exits in two steps: content first (`.leaving`), then the background (`.done`). The loading pieces must not change size or move after landing; the user asked for that explicitly.
- **Read input values before re-rendering.** `replayPause()` re-renders the slider, so the replay slider handler reads `e.target.value` first.
- **Python string-replace edits:** a substring can match more often than you expect (for example `.splash-title {` also appears inside another rule). Assert `count == 1` and anchor on unique text.
- **Spacebar on a focused button clicks it.** The replay keyboard handler deliberately ignores Space when a button has focus.
