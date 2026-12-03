# Checkers

A polished checkers game for the browser. Play a friend online through a link, or two people on one device.

- Standard American rules: 8×8 board, Black moves first, captures are mandatory, multi-jumps, men move forward only, kings move one square in any direction. A man that gets crowned ends its move.
- You win when your opponent has no legal moves, including when they have no pieces left. 40 moves each with no capture and no man moving is a draw.
- Click or drag pieces. For a multi-jump, click each landing square in turn.
- Move history in standard notation, a captured-piece tally, rematch (colors swap), and resign.
- Sound effects are generated in the browser (no audio files). The mute setting is remembered.
- Light and dark themes, and reduced motion is respected.

## Playing online

1. Click **Create online game** and send your friend the link, or the 6-letter code.
2. The game starts when they open it. The host plays Black first, and colors swap on every rematch.

Your browsers connect to each other directly (WebRTC via [PeerJS](https://peerjs.com/)). PeerJS's free public server is used only to introduce the two browsers, so there's no game server to run.

Things to know:
- **The host's page is the game room.** If the host closes the tab, the game ends. If either player refreshes or briefly loses connection, the game reconnects and picks up where it left off.
- A few very strict networks (some corporate or school Wi-Fi) block peer-to-peer connections. If you can't connect, try a phone hotspot.

## Running locally

The game uses ES modules, so it has to be served over HTTP. Opening `index.html` directly won't work.

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

To test online play on one computer, open the invite link in a second browser or a private window.

## Putting it online (free)

It's a static site with no build step. Upload the folder as it is:

- **Netlify Drop:** drag the project folder onto <https://app.netlify.com/drop> and you get a public URL immediately.
- **GitHub Pages:** push this repo to GitHub, then go to *Settings → Pages → Deploy from branch → main / root*.

## Tests

Rules engine tests:
- In a browser: serve the folder and open `/tests.html`
- On macOS from a terminal: `/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m js/run-tests.js`

## Files

| File | Purpose |
| --- | --- |
| `js/rules.js` | Pure game engine: legal moves, captures, crowning, win and draw |
| `js/board.js` | Board rendering, click and drag input, move animations |
| `js/net.js` | Peer-to-peer connection, reconnects, heartbeat |
| `js/main.js` | App flow: lobby, local, host and guest modes, UI panels |
| `js/sound.js` | Synthesized sound effects |
| `js/fx.js` | Particle bursts and confetti |
| `css/style.css` | All styling |
