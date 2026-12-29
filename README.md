# Deep Sweep

Minesweeper, but it's a race. Up to 8 players get the same board, and the first to open every safe tile wins. First to 3 wins takes the match. Hit a mine and you start over on a new board. Every race goes deeper, from the sunlit shallows down to the trench at 10,000 m.

**Play:** https://proffesserpp.github.io/deepsweeper/

Hit **Play with friends** and send the invite link or the 4-letter code. No friends around? Race the bots, or try the **Daily dive**: one board a day, the same for everyone, against the clock. Race a friend's ghost there, or send yours.

After each race you get a chart of who led when, and a look at the mine that got you: which numbers gave it away, or the safe move you missed. The winning run plays back on the result card. Join in the middle of a race and you watch the leader until the next one. Tap a racer to watch them instead.

Tap the microphone to talk while you race. Nobody is on mic until they tap it, a green ring shows who is talking, and the speech bubble has a mute switch for each player. Voices go straight from player to player, so some school and work networks block them, and anybody with the room code can join in.

Refresh the page, lock your phone or lose signal, and you get your seat back: same board, same wins. If the host leaves, a friend takes over the room and the race goes on.

About one race in three, something rare swims under the board. The **Dive log** keeps the ones you have met. On a phone you can add the game to your home screen.

<p>
  <img src="docs/midnight.jpg" alt="A race at Midnight depth on a laptop" width="640">
  <img src="docs/phone.jpg" alt="The same game on a phone" width="185">
</p>

## Controls

| | Open | Flag |
|---|---|---|
| Mouse | Click | Right click |
| Touch | Tap | Hold, or switch to Flag |
| Keyboard | Arrows or WASD to move, Space | F |

Keys 1 to 8 send a quick reaction, like "gg" or "cooked". On a phone, use the speech bubble button. Pinch to zoom the board and drag to move it.

In the lobby, "Show QR" puts the room on screen for friends next to you to scan.

## Run it yourself

No build step. Serve the folder and open http://localhost:3000:

```bash
python3 -m http.server 3000
```

Tests, with Node 22 or newer:

```bash
node --test "test/*.test.js"
```

The `test/*.e2e.mjs` browser tests also need Playwright, the `peer` package, and the server above running.

## How online play works

The host's browser runs the race and friends connect to it directly with [PeerJS](https://peerjs.com). The free PeerJS service only helps them find each other. Every browser knows where the mines are, so this is for playing with friends, not for prizes.

Built with [three.js](https://threejs.org) and PeerJS, both MIT licensed (see `vendor/`).
