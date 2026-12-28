<div align="center">

# NFS3 Web

**Need for Speed III: Hot Pursuit, recompiled to run in your browser, with online multiplayer.**

Open the page, download the game files automatically, and race your friends.

![WebAssembly](https://img.shields.io/badge/WebAssembly-threads-654ff0?logo=webassembly&logoColor=white)
![WebGL 2](https://img.shields.io/badge/WebGL-2.0-990000?logo=webgl&logoColor=white)
![Online](https://img.shields.io/badge/online-WebRTC%20%2B%20relay-2b7bff)
![Hosted game files](https://img.shields.io/badge/game%20files-auto%20download-ffb400)

Also in your browser: **[nfs2se.xyz](https://nfs2se.xyz/)** (Need for Speed II: Special Edition) ·
**[nfs4.xyz](https://nfs4.xyz/)** (Need for Speed: High Stakes) ·
**[nfs5.xyz](https://nfs5.xyz/)** (Need for Speed: Porsche Unleashed)

<img src="docs/screenshots/lobby.webp" alt="NFS3 Web online room: race setup, driving assists, players with their cars and gearbox tags, last race results and chat" width="900">

</div>

---

## What is this?

NFS3 Web takes the original 1998 PC game, specifically the **modern patch** of *Need for Speed III: Hot
Pursuit*, and turns it into something a browser can run. It doesn't emulate a PC, and it isn't a
remake. It **statically recompiles** the game's own x86 code into C and then into WebAssembly, so it
runs the real game logic, physics and AI. Windows, DirectX, the Voodoo2 graphics card and the
network stack are replaced by a small runtime written for the web.

- 🏎️ **The real game.** The original code runs, recompiled, not reimplemented.
- 🎮 **GPU rendering.** The game's Voodoo2 (Glide 3) path goes straight to WebGL 2 at a sharp integer scale.
- 🌐 **Online play in the browser.** Up to 8 players per room, direct browser-to-browser
  connections (WebRTC) through TURN or the server when they can't connect, room browser, passwords and invite links.
  Up to 6 police cars and 16 cars in all, and room rules: ghost players, AT+, tuning and instant steering allowed or not.
- 🏁 **Lap records with replays.** Every player's best lap per track, under a name that's theirs
  (a passphrase, no account), with the game's own replay of that race. Boards for all cars or class A, B or C.
- 📱 **Phones and tablets.** Touch buttons, a thumb stick or tilt steering.
- 🌍 **Hosted game files.** The server supplies the game files automatically. Each
  browser downloads them once and caches them in private storage.
- 💾 **No install.** After the first download, Start is one click.

## The original game, and what we added

NFS3 Web is **not a remake and not a re-tuned version**. The game you drive is the original:

| Untouched: the real NFS3 | Added by this project |
|---|---|
| **Handling and physics.** Every car drives exactly like the PC original. The game's own code runs, recompiled, not rewritten or re-tuned. | **Static recompilation.** x86 machine code is translated to C and then WebAssembly, so it runs in the browser without a PC emulator. |
| **Cars, tracks, AI, police.** The original hosted game data, and the original opponent and Hot Pursuit logic. | **Voodoo2 on your GPU.** The 3dfx Glide 3 graphics path is redrawn with WebGL 2: Voodoo color combiners, W-buffer depth and fog, sharp integer scaling. |
| **Music and sound.** The original soundtrack and effects through the game's own sound engine (`eacsnd.dll`). | **Internet multiplayer.** The game's LAN (IPX) mode now works over the internet: lobby, rooms with passwords, WebRTC peer-to-peer links, redundant packets, best-host pick. |
| **Menus and modes.** Single Race, Hot Pursuit, Knockout, Tournament, Car Showcase. | **Browser integration.** OPFS game storage, AudioWorklet sound, mouse capture, frame pacing for hidden tabs, crash and stall reporting. |

**Base patch.** NFS3 Web runs the **[NFS3 Modern Patch](https://veg.by/en/projects/nfs3/)** by VEG
(Evgeny Vrublevsky): HD and widescreen support, modern-Windows fixes, faster loading and more than
200 bug fixes. The game folder on the server needs the Modern Patch installed (the English
base is what's been tested).

**Unlocked from the start.** The bonus cars (El Niño, Mercedes CLK GTR, Jaguar XJR-15, the
Pursuit Lamborghini Diablo SV and Pursuit El Niño) and the bonus track Empire City are there
from the first race, set in the game's own "awarded" flags (`runtime/game.c`; `RT_LOCKED=1`
keeps the original locks). Gamepads and wheels work as DirectInput joysticks.

**Settings and mods on the start page.** *Game Settings* (kept in the browser) covers intro
movies, starting in fullscreen, an fps counter, unlocks, controllers, the largest resolution
offered, render sharpness and volume. *Mods* is one switch for rata_536's remastered cars (every
car, the police and traffic cars, PSX-style loading slides). The server hosts the set: build it
from the authors' archives (each saved as `<id>.zip`, ids in `web/mods.json`) with
`node tools/build-mods.mjs ARCHIVE_DIR`, which writes `web/mods/rata536/` (git-ignored, like the
game files). Switching it on copies the files into the game in the browser (`web/mods.js`),
backing up what they replace; switching it off puts the originals back.

**Lap records, names and replays.** The start page keeps every player's best lap on each track,
in both directions, tagged for mirrored, night, weather and instant steering (laps driven with
mods on don't count). Each browser gets a player key, 8 words that are never shown unless you ask:
the server stores only a hash of them. The key owns your name, so you can change it and your laps
go with it, and the same 8 words on another device make you the same player there
(*Your name › Use on another device*). After every race that isn't online, the game's own replay
of it (`replay.rp3`) goes up with the laps, and **▶ replay** on a best lap puts that replay into
your game under *Load › Replays*.

**Phones and tablets.** On-screen buttons, a thumb stick or tilting the phone like a wheel. The
game takes them as a controller, so steering is gentle or hard as with a gamepad. A finger on
the picture works as the mouse. `?touch=1` shows the controls anywhere, `?touch=0` hides them.

**Our runtime fixes.** A few things the game expects from Windows had to be emulated precisely
before it ran correctly, for example:
- the `NUL` device that the car screen opens;
- `WaitForMultipleObjects` semantics, whose bug caused an occasional start-up hang;
- socket close waking blocked readers, which froze race starts;
- the Glide `grGet` query IDs;
- `SetCurrentDirectoryA`, without which saved replays, ghosts, knockouts and tournaments never
  appeared under *Load*.

These fixes live in the runtime, not in the game's code or data.

## Screenshots

| Room page before the race | On a phone |
|---|---|
| <img src="docs/screenshots/room.png" alt="Room page with members, pings, best host and invite link" width="560"> | <img src="docs/screenshots/mobile.png" alt="Start page on a phone" width="220"> |

<details>
<summary>Built-in stats page (sample data)</summary>

<img src="docs/screenshots/stats.png" alt="Self-hosted analytics: visitors, game starts, load time, browsers" width="760">

</details>

> Screenshots show only this project's own pages. In-game footage is left out on purpose: the
> game's graphics belong to EA.

## How it works

```mermaid
flowchart LR
  subgraph you["Your machine (build once)"]
    exe["nfs3.exe + drivers<br/>(your copy)"] --> lift["tools/lift.py<br/>x86 → C"]
    lift --> gen["gen/*.c<br/>(local, git-ignored)"]
    rt["runtime/*.c<br/>Win32 · DirectX · Glide · WSOCK"] --> emcc
    gen --> emcc["Emscripten"] --> wasm["web/dist/nfs3.wasm<br/>(local, git-ignored)"]
  end
  subgraph browser["Each player's browser"]
    files["game data<br/>(OPFS, private)"] --> game
    wasm --> game["game threads<br/>(Web Workers)"]
    game --> gl["WebGL 2"]
    game --> audio["AudioWorklet"]
    game <--> net["WebRTC / relay"]
  end
```

1. **Lifting.** `tools/lift.py` disassembles `nfs3.exe`, the Voodoo2 driver and the sound DLL with
   Capstone. Every guest function becomes a C function, with guest registers promoted to locals
   so the C compiler can optimise them.
2. **Runtime.** `runtime/` reimplements the Windows APIs the game imports (files, threads, timers,
   windows, input), plus DirectDraw, DirectSound, DirectInput, **Glide 3** (recorded per frame and
   replayed by a WebGL 2 renderer with an uber-shader for the Voodoo combiners, W-buffer depth and
   fog) and **WSOCK32** (IPX sockets on a virtual LAN).
3. **Browser.** Emscripten builds everything with threads (`SharedArrayBuffer`). The game's
   files are read from the Origin Private File System, frames are drawn on the page's animation
   frame, and audio goes through an AudioWorklet.

More detail, including the binary analysis and debugging notes, is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Online play

NFS3's own netcode is a host-relayed input lockstep at 32 Hz, built for the game's LAN mode.
NFS3 Web makes a **room** on the server look like a LAN to the game:

- Every player in a room gets a virtual IPX network address. The game's "Games Available"
  browser finds the host automatically, so nobody types an IP address.
- Browsers connect **directly to each other** with WebRTC data channels. They're unordered and never
  retransmit, and every message also carries the previous two packets, so a lost packet is
  recovered with the next one about 31 ms later. Peers that can't connect directly link through
  TURN servers close to them (Cloudflare, when the server has a key in
  `build/cloudflare/turn.json`; check it with `node tools/turn-check.mjs`), and otherwise through
  this server. The room shows each link as direct, via TURN or via server.
- Clients hand the host's updates to the game at a **steady beat** (a small jitter buffer with
  stand-ins for late updates), so a late packet no longer freezes the race.
- `?icetest` logs what each STUN and TURN server gives this browser, for players whose links
  never come up.
- The lobby shows each player's ping and recommends the **best host**: the host's car reacts
  instantly, and everyone else waits one round trip to the host.
- Your lobby name is also your name in the game (up to 10 characters), and a room only takes
  players on the same build, since different builds would desync in a race.
- The start page shows who is online and racing, the most active players, the daily race, and
  a **Notify me** button (Web Push: when someone opens a room, and for the daily race).
- `?networker=1` (remembered; `?networker=0` turns it off) moves relayed packets into a Web
  Worker with its own socket, so they never wait for the page's main thread. Direct WebRTC
  links stay on the main thread (Chrome can't move them to a worker).

**Racing with friends:**

1. Everyone opens the page and waits for the automatic game download.
2. One player clicks **Create Room** (name, optional password, 2–8 players) and shares the invite link.
3. Everyone clicks **Start Game**.
4. The best host goes to *Connect Players → Network IPX → Create Game* (choose *Peer-to-Peer* for two players).
5. The others pick the game under *Games Available* and click *Join Game*.

## Getting started

### What the host needs

- **A copy of NFS3: Hot Pursuit for PC with the modern patch.** The folder with `nfs3.exe`,
  `fedata/`, `gamedata/` and `drivers/`. The build is checked against the exe's SHA-256 (see
  `ARCHITECTURE.md`).
- **A Linux build machine** with `clang`, `python3`, SDL2 and Mesa (GLES/EGL) for the native build, and
  [Emscripten](https://emscripten.org/) for the web build.
- **Node.js 22+** for the dev server and lobby (no npm packages needed).
- **A recent Chrome, Edge, Firefox or Safari** with WebGL 2 for playing.

### Build

```sh
git clone https://github.com/mrz944/nfs3-web.git && cd nfs3-web

# Python tools for the lifter
python3 -m venv .venv && .venv/bin/pip install capstone pefile

# copy your game folder to ./game (never modify your original install)
cp -r "/path/to/Need for Speed III" game

./build.sh game        # lift the game + native Linux build (debugging, headless tests)
./build-web.sh game    # browser build → web/dist/nfs3.{js,wasm}
```

### Run

```sh
node web/serve.mjs 8080 --game game                 # http://localhost:8080/
node web/serve.mjs 8080 --game game --tailscale     # optional tailnet-only hosting
```

Open the page, wait for the game files to download, then click **Start Game**.
Players do not need a local game copy. The first visit downloads about 442 MB; later visits use the browser cache.
Keyboard controls are the original ones. Click the picture to capture the mouse, and press Esc to release it.

> The game files can also come from Cloudflare R2 or any CDN with CORS instead of your
> machine: `node tools/pack-game.mjs game` makes a resumable gzip pack (347 MB), and
> `web/game-source.json` points the page at it. See [R2 hosting](docs/r2.md).
>
> Public hosting uses Cloudflare Tunnel: `https://nfs3.xyz` forwards to the local server.
> See [Cloudflare setup](docs/cloudflare.md). The game server and `cloudflared` run as systemd
> user services, with the NFS2 and NFS4 sites and the staging sites ([deploy/systemd](deploy/systemd/README.md)).
> The local server binds only to loopback; no inbound router ports are needed.

`serve.mjs` options:

| Option | What it does |
|---|---|
| `--tailscale [port]` | publish over HTTPS on your tailnet (default port 10000), removed again on exit |
| `--game DIR` | serve this game folder for automatic download into each browser (no folder picker), including through Funnel |
| `--funnel [port]` | publish the page, game files and `web/dist/` through Tailscale Funnel, open to everyone. Default public port 443 (no port in the URL), forwarding to the local server port; supported ports 443, 8443 or 10000 |
| `--daily HH:MM[,HH:MM]` | a daily race at that time, or at several (server clock): countdown on the start page, push notifications 10 minutes before and at the start, and a Join button (`/#race`) that puts everyone in the same room |
| `--relay-tcp PORT\|PATH` | lobby endpoint for native test builds (`RT_NET=…`) |
| `--data DIR` | keep the server's data in DIR instead of `build/` (for test servers) |

The server keeps its data in `build/`, on your machine only:

| Folder | What's in it |
|---|---|
| `clientlogs/` | page logs per session, room logs |
| `analytics/` | cookie-free analytics, summary at `/__stats` |
| `laps/` · `replays/` | lap records · their replays (gzipped) |
| `players/` | players (hashed keys, names) and which sessions were whose |
| `push/` | Web Push keys and subscriptions |
| `cloudflare/turn.json` | the optional TURN key |

`/__stats` asks for a password (any user name): `NFS3_STATS_PASSWORD`, or the one the server
writes to `build/stats-password` on first start. Its Players section looks up one player;
`node tools/players.mjs` does the same from the terminal and fixes names and laps by hand
(`who`, `list`, `give`, `rename`, `forget`).

**Community.** *What's New* on the start page reads `web/changelog.json`, and
`node tools/discord/changelog.mjs` posts the same days to Discord. `tools/discord/setup.mjs`
sets up the Discord server's channels, roles and texts from `content.mjs` (see
[Discord](docs/discord.md)).

## Project layout

```
tools/        lifter (lift.py), PE parser, profiler, test helpers, game packs,
              mods, players.mjs, turn-check.mjs, discord/ (server setup, changelog)
runtime/      Win32 / DirectX / Glide / WSOCK runtime (C), GPU renderer
web/          page (index.html, main.js), lobby + relay (relay.mjs, net.js),
              dev server (serve.mjs), analytics (analytics.mjs), lap records
              (laps.mjs), players and their passphrases (players.mjs, words.js),
              lap replays (replays.mjs, replay-watch.js), push (push.mjs), mods
              (mods.js), What's New (changelog.json)
docs/         hosting (cloudflare.md, r2.md), Discord (discord.md), screenshots
build.sh      lift + native build          build-web.sh   Emscripten build
gen/ build/ web/dist/ game/               local only, never committed
```

## Native build and debugging

The native Linux build runs the same recompiled game in a window or headless, which makes most
bugs much easier to chase than in a browser.

| Variable | Purpose |
|---|---|
| `RT_HEADLESS=1 RT_DUMP=N` | no window, write every Nth frame to `build/frames/` |
| `RT_INPUT="ms:KEY,ms:CLICK@x;y,…"` | scripted keyboard and mouse input |
| `RT_VERBOSE=1..3` · `RT_TRACE=addr,…` | runtime log · trace lifted functions |
| `RT_PROF=file` | sampling profiler (`tools/prof.py`) |
| `RT_FPS_LOG=1` | log frames per second |
| `RT_TICK_MS=15.625` · `RT_HEARTBEAT_US=2900` | timed waits wake only on such ticks (like a browser on Windows) · the audio worklet's heartbeat |
| `RT_NET=unix:PATH RT_ROOM=… RT_NAME=…` | join an online room natively |
| `RT_NET_TRACE` · `RT_NET_STATS` · `RT_NET_LOSS=%` · `RT_NET_DELAY=ms` | packet trace, per-second stats, simulated loss and latency |
| `RT_NETSYNC=0` · `RT_CARLOG=ms` | online without the smoother play · log the cars' positions |
| `RT_NET_STALL=every:ms` · `RT_SYNC_AHEAD=x` · `RT_SYNC_SNAP=1` | freeze the game now and then (a slow computer) · move others' cars ahead by x times their delay (default 1) · the old jump-into-place rule |
| `RT_NET_JITTER=ms` · `RT_PACE=buffer_ms[:standin_ms]` | up to that much extra random delay on incoming packets · the client's steady beat: bundles in hand before the game gets them, and how long stand-ins cover a silent host (default 40:250, 0 = off) |
| `RT_MEMDUMP=s:n:frames` | guest memory snapshots to `build/mem/` |
| `tools/audiosim.sh`, then `RT_WAV=f RT_SIM_DRIFT=x build/nfs3sim` | the browser's audio path natively, recorded to a WAV (sound card off by x, e.g. -0.0003); `RT_RESYNC_LOG` logs mixer jumps |

`tools/nettest.sh` runs two headless instances in the same room for multiplayer tests.

## Status

- ✅ Menus, car showcase, single races, Hot Pursuit, GPU rendering, sound, keyboard and mouse
- ✅ Online: lobby, rooms with passwords, TURN, the steady beat, races tested across browsers
- ✅ Lap records with player names and replays; phones and tablets; gamepads and wheels; mods
- 🚧 Next: rollback (prediction) netcode so clients have no input lag either; wider browser testing

## Credits

Made by **[Marcin Zadka](https://github.com/mrz944)**.

- The approach follows [nfsu2-web](https://github.com/th0mk/nfsu2-web), which did the same for *NFS Underground 2*.
- [NFS3 Modern Patch](https://veg.by/en/projects/nfs3/) by VEG is the patched game this project runs.
- [OpenNFS](https://github.com/OpenNFS/OpenNFS) was a reference for the game's data formats.
- [Capstone](https://www.capstone-engine.org/) and [Emscripten](https://emscripten.org/) make this possible.
- Site fonts: [Silkscreen](https://github.com/googlefonts/silkscreen) and [Russo One](https://fonts.google.com/specimen/Russo+One), both under the SIL Open Font License (`web/fonts/`).

*Need for Speed* and *Hot Pursuit* are trademarks of Electronic Arts. This is an unofficial fan
project, not affiliated with or endorsed by EA. Generated builds and game assets remain
git-ignored; the running server supplies them to players from the configured game folder.
