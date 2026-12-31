<div align="center">

<a href="https://nfs3.xyz/"><img src="docs/screenshots/banner.webp" alt="Need for Speed III: Hot Pursuit. The real 1998 game in your browser, online. Two police cars chase you down a night road" width="900"></a>

# NFS3 Web

**Need for Speed III: Hot Pursuit, recompiled to run in your browser, with online multiplayer.**

Open the page, let the game download once, and race your friends.

**[▶ Play at nfs3.xyz](https://nfs3.xyz/)** · [Join the Discord](https://discord.gg/sAjTGE7gkw)

![WebAssembly](https://img.shields.io/badge/WebAssembly-threads-654ff0?logo=webassembly&logoColor=white)
![WebGL 2](https://img.shields.io/badge/WebGL-2.0-990000?logo=webgl&logoColor=white)
![Online](https://img.shields.io/badge/online-WebRTC%20%2B%20relay-2b7bff)
![Hosted game files](https://img.shields.io/badge/game%20files-auto%20download-ffb400)

Also in your browser: **[nfs2se.xyz](https://nfs2se.xyz/)** (Need for Speed II: Special Edition) ·
**[nfs4.xyz](https://nfs4.xyz/)** (Need for Speed: High Stakes) ·
**[nfs5.xyz](https://nfs5.xyz/)** (Need for Speed: Porsche Unleashed)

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
- 🌐 **Online play in the browser.** Rooms for up to 8 players, or Quick Race to find one. Set up the
  race, click Ready, and it starts by itself. Browsers connect directly to each other (WebRTC), or through
  TURN or the server when they can't.
- 🚓 **Hot Pursuit with friends.** Up to 6 police cars and 4 traffic cars on top of the players.
- 🛜 **Smooth online.** A bad connection doesn't freeze the race: your game keeps going, and the
  other cars catch up.
- 🏁 **Lap records with replays.** Every player's best lap on each track, under a name that's theirs
  (a passphrase, no account), with the game's own replay of that race. Boards for stock and open
  laps, and for class A, B or C cars.
- 📱 **Phones and tablets.** Touch buttons, a thumb stick or tilt steering.
- 🌍 **Hosted game files.** The server supplies the game files automatically. Each
  browser downloads them once and caches them in private storage.
- 💾 **No install.** After the first download, Play is one click.

## Screenshots

| The start page | Lap records |
|---|---|
| <img src="docs/screenshots/home.webp" alt="Start page: the night police chase, Play and Play Online, who is racing right now, the daily race" width="440"> | <img src="docs/screenshots/records.webp" alt="Lap records: the stock laps of class B cars on Atlantica, with gearbox and steering tags" width="440"> |

<div align="center">

**An online room**

<img src="docs/screenshots/lobby.webp" alt="An online room: race setup, online rules, the last race's results, players with their cars and pings, chat, and the countdown" width="760">

**On a phone**

<img src="docs/screenshots/phone.webp" alt="The start page, an online room and the lap records on a phone" width="760">

</div>

<details>
<summary>Built-in stats page</summary>

<img src="docs/screenshots/stats.webp" alt="Self-hosted statistics: visitors, game starts, load times, days" width="760">

</details>

> The players, times and numbers in these pictures are made up. They show only this project's own pages:
> in-game footage is left out on purpose, since the game's graphics belong to EA.

## The original game, and what we added

NFS3 Web is **not a remake and not a re-tuned version**. The game you drive is the original:

| Untouched: the real NFS3 | Added by this project |
|---|---|
| **Handling and physics.** Every car drives exactly like the PC original, unless you switch on one of the extras in Options. The game's own code runs, recompiled, not rewritten or re-tuned. | **Static recompilation.** x86 machine code is translated to C and then WebAssembly, so it runs in the browser without a PC emulator. |
| **Cars, tracks, AI, police.** The original hosted game data, and the original opponent and Hot Pursuit logic. | **Voodoo2 on your GPU.** The 3dfx Glide 3 graphics path is redrawn with WebGL 2: Voodoo color combiners, W-buffer depth and fog, sharp integer scaling. |
| **Music and sound.** The original soundtrack and effects through the game's own sound engine (`eacsnd.dll`). | **Internet multiplayer.** The game's LAN (IPX) mode now works over the internet: rooms with their own race setup, rules and chat, WebRTC links between the players, and races that don't wait for a late packet. |
| **Menus and modes.** Single Race, Hot Pursuit, Knockout, Tournament, Car Showcase. | **Browser integration.** OPFS game storage, AudioWorklet sound, mouse capture, frame pacing for hidden tabs, crash and stall reporting. |

**Base patch.** NFS3 Web runs the **[NFS3 Modern Patch](https://veg.by/en/projects/nfs3/)** by VEG
(Evgeny Vrublevsky): HD and widescreen support, modern-Windows fixes, faster loading and more than
200 bug fixes. The game folder on the server needs the Modern Patch installed (the English
base is what's been tested).

**Unlocked from the start.** The bonus cars (El Niño, Mercedes CLK GTR, Jaguar XJR-15, the
Pursuit Lamborghini Diablo SV and Pursuit El Niño) and the bonus track Empire City are there
from the first race, set in the game's own "awarded" flags (`runtime/game.c`; `RT_LOCKED=1`
keeps the original locks). Gamepads and wheels work as DirectInput joysticks.

**Options.** The page's *Options* screen (kept in the browser) covers fullscreen, gamepads and wheels,
rumble, volume, touch controls, resolutions, sharpness, intro movies, an fps counter and unlocks. Three extras
change how a car drives. All are off by default, and laps driven with them carry a tag:

| Extra | Tag | What it does |
|---|---|---|
| Instant steering | IS | the wheels snap to full lock at once, like the old NFS3 joystick trick |
| Smarter automatic gearbox | AT+ | takes the gear that pulls hardest at your speed |
| Speedrun tuning | TUN | every car tuned the way NFS3 speedrunners do it |

**Mods.** One switch, also in Options, for rata_536's remastered cars (every car, the police and
traffic cars, PSX-style loading slides). The server hosts the set: build it from the authors'
archives (each saved as `<id>.zip`, ids in `web/mods.json`) with
`node tools/build-mods.mjs ARCHIVE_DIR`, which writes `web/mods/rata536/` (git-ignored, like the
game files). Switching it on copies the files into the game in the browser (`web/mods.js`),
backing up what they replace; switching it off puts the originals back.

**Lap records, names and replays.** The *Lap Records* screen keeps every player's best lap on each
track, in both directions, for all cars or only class A, B or C. There are three boards: *Stock* (no
driving assists, tuning or AT+), *Open* (everything, with filters) and *Cheats & Mods*. Mirrored, night,
weather, gearbox, steering and assists show as tags.

Each browser gets a player key, 8 words that are never shown unless you ask: the server stores only
a hash of them. The key owns your name, so you can change it and your laps
go with it, and the same 8 words on another device make you the same player there
(*Your name › Use on another device*).

After every race that isn't online, the game's own replay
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

**Racing with friends:**

1. Open [nfs3.xyz](https://nfs3.xyz/) and pick **Play Online**.
2. Click **Create Room** (name, optional password, 2–8 players) and send the invite link. Or click
   **Quick Race**: it joins an open room, or opens one that others' Quick Race will find.
3. The room's owner sets up the race. Everyone picks their own car, gearbox and colour.
4. Click **Ready**. With two players ready a countdown starts, and then every game starts and joins by
   itself: nobody touches the game's network menus.
5. After the race everyone is back in the room with the results, ready for the next one.

| The room's owner sets | |
|---|---|
| **Race** | Single Race or Hot Pursuit, track, 2, 4 or 8 laps, direction, mirrored, night, weather, car class, AI opponents, traffic |
| **Online rules** | Smooth online, how many police (up to 6) and traffic cars (up to 7, in Hot Pursuit 4), ghost players you can drive through, and whether AT+, speedrun tuning and instant steering are allowed |
| **Driving assists** | the game's own: braking, traction, collision recovery and so on |

A race has at most 16 cars. The original game stops at 8 online, police and traffic included.

**Around the races.** The start page shows who is online and racing, the most active players and the
**daily race**, which puts everyone who joins in the same room. **Notify me** (Web Push) tells you
when someone opens a room and when the daily race is near. A Discord bot can post open rooms too
(see [Discord](docs/discord.md)).

### How it works online

A **room** on the server looks like a LAN to the game: every player gets a virtual IPX address, and
the game's own network code finds the others.

- **Smooth online** (on by default). In the original, every game waits until it has everyone's
  controls for the next step, 32 times a second, so one late packet stops everybody. Here each game
  runs on its own clock and files the others' controls as it last heard them. The players also send
  where their cars really are, and the game eases them there. A player who drops out turns into a
  see-through ghost until they're back. With the setting off, the race runs in step as in 1998, with
  a small buffer that evens out late packets.
- **Direct links.** Browsers connect to each other with WebRTC data channels, unordered and without
  retransmits. Every message also carries the previous two packets, so a lost one arrives with the
  next. Players who can't connect directly go through TURN servers near them (Cloudflare, when the server has a key in
  `build/cloudflare/turn.json`; check it with `node tools/turn-check.mjs`), and otherwise through
  this server. The room shows each link as direct, via TURN or via server.
- **Host.** The room picks the player with the best connection to everyone, unless the owner chooses.
- **Slow connections** are named: a line in the race and the room says whose connection is unsteady, and
  what helps.
- **Same build only.** A room only takes players on the same build, since different builds
  could disagree about the race. Names are up to 10 characters, as in the game.

For finding faults: `?icetest` logs what each STUN and TURN server gives this browser, and
`?networker=1` (remembered; `?networker=0` turns it off) moves relayed packets into a Web Worker with its own
socket, so they never wait for the page's main thread.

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

Open the page and click **Play**.
Players do not need a local game copy. The first visit downloads about 442 MB; later visits use the browser cache.
Keyboard controls are the original ones, and gamepads, wheels and touch work too. Click the picture to capture the mouse, and press Esc to release it.

> The game files can also come from Cloudflare R2 or any CDN with CORS instead of your
> machine: `node tools/pack-game.mjs game` makes a resumable gzip pack (347 MB), and
> `web/game-source.json` points the page at it. See [R2 hosting](docs/r2.md).
>
> Public hosting uses Cloudflare Tunnel: `https://nfs3.xyz` forwards to the local server.
> See [Cloudflare setup](docs/cloudflare.md). The game server and `cloudflared` run as systemd
> user services, with the other NFS sites and the staging sites ([deploy/systemd](deploy/systemd/README.md)).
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
| `analytics/` | cookie-free analytics, summary at `/__stats`; the Stats screen's plots (`web/usage.mjs`) come from it and the laps |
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
runtime/      Win32 / DirectX / Glide / WSOCK runtime (C), GPU renderer, online races
              (net.c), the autopilot through the game's menus (autopilot.c)
web/          page (index.html, main.js), rooms (lobby.mjs, room.js), relay and
              links (relay.mjs, net.js), dev server (serve.mjs), analytics (analytics.mjs), lap records
              (laps.mjs), players and their passphrases (players.mjs, words.js),
              lap replays (replays.mjs, replay-watch.js), tournaments (cups.mjs, tournaments.js,
              cup.js, cup.html, cupdates.mjs), push (push.mjs, notify.js), mods
              (mods.js), What's New (changelog.json)
docs/         hosting (cloudflare.md, r2.md), Discord (discord.md), screenshots,
              this page's banner (banner.html, banner.mjs)
build.sh      lift + native build          build-web.sh   Emscripten build
gen/ build/ web/dist/ game/               local only, never committed
```

## Native build and debugging

The native Linux build runs the same recompiled game in a window or headless, which makes most
bugs much easier to chase than in a browser.

| Variable | Purpose |
|---|---|
| `RT_HEADLESS=1 RT_DUMP=N` | no window, write every Nth frame to `build/frames/` (`RT_DUMP_FROM=ms` starts later, `RT_DUMP_SIZE=1280x960` sets the size) |
| `RT_INPUT="ms:KEY,ms:CLICK@x;y,…"` | scripted keyboard and mouse input |
| `RT_VERBOSE=1..3` · `RT_TRACE=addr,…` | runtime log · trace lifted functions |
| `RT_PROF=file` | sampling profiler (`tools/prof.py`) |
| `RT_FPS_LOG=1` | log frames per second |
| `RT_TICK_MS=15.625` · `RT_HEARTBEAT_US=2900` | timed waits wake only on such ticks (like a browser on Windows) · the audio worklet's heartbeat |
| `RT_NET=unix:PATH RT_ROOM=… RT_NAME=…` | join an online room natively |
| `RT_NET_TRACE` · `RT_NET_STATS` · `RT_NET_LOSS=%` · `RT_NET_DELAY=ms` | packet trace, per-second stats, simulated loss and latency |
| `RT_AUTO=host\|client` · `RT_AUTO_RACE="track=4,laps=4,night=1"` | go through the menus into an online race by itself, with these settings |
| `RT_FREE_RUN=1` · `RT_NET_GAP=every_ms:ms` | Smooth online (the page has it on) · let the line go silent now and then |
| `RT_NETSYNC=0` · `RT_CARLOG=ms` | online without the smoother play · log the cars' positions |
| `RT_NET_STALL=every:ms` · `RT_SYNC_AHEAD=x` · `RT_SYNC_SNAP=1` | freeze the game now and then (a slow computer) · move others' cars ahead by x times their delay (default 1) · the old jump-into-place rule |
| `RT_NET_JITTER=ms` · `RT_PACE=buffer_ms[:standin_ms]` | up to that much extra random delay on incoming packets · the client's steady beat: bundles in hand before the game gets them, and how long stand-ins cover a silent host (default 40:250, 0 = off) |
| `RT_MEMDUMP=s:n:frames` | guest memory snapshots to `build/mem/` |
| `tools/audiosim.sh`, then `RT_WAV=f RT_SIM_DRIFT=x build/nfs3sim` | the browser's audio path natively, recorded to a WAV (sound card off by x, e.g. -0.0003); `RT_RESYNC_LOG` logs mixer jumps |

`tools/nettest.sh` runs two headless instances in the same room for multiplayer tests, and
`node tools/lobbytest.mjs` tests the rooms: countdown, launch, results, who may do what.

## Status

- ✅ Menus, car showcase, single races, Hot Pursuit, GPU rendering, sound, keyboard and mouse
- ✅ Online: rooms that start the race by themselves, races back to back, Smooth online, police and
  traffic for up to 16 cars, TURN
- ✅ Lap records with player names, classes and replays; phones and tablets; gamepads and wheels; mods
- 🚧 Not yet: Knockout and Tournament in online rooms
- 🚧 Smooth online is new (December 2026): reports from phones and long-distance races are welcome in
  [Issues](https://github.com/mrz944/nfs3-web/issues) or on [Discord](https://discord.gg/sAjTGE7gkw)

## Credits

Made by **[Marcin Zadka](https://github.com/mrz944)**.

- The approach follows [nfsu2-web](https://github.com/th0mk/nfsu2-web), which did the same for *NFS Underground 2*.
- [NFS3 Modern Patch](https://veg.by/en/projects/nfs3/) by VEG is the patched game this project runs.
- [OpenNFS](https://github.com/OpenNFS/OpenNFS) was a reference for the game's data formats.
- [Capstone](https://www.capstone-engine.org/) and [Emscripten](https://emscripten.org/) make this possible.
- Site fonts: [Silkscreen](https://github.com/googlefonts/silkscreen) (changed a little),
  [Russo One](https://fonts.google.com/specimen/Russo+One) and [Jersey 10](https://fonts.google.com/specimen/Jersey+10),
  under the SIL Open Font License, and [Twemoji Country Flags](https://github.com/talkjs/country-flag-emoji-polyfill)
  (licences in `web/fonts/`). The menu and LED fonts are drawn for this project (`tools/fonts/`).

*Need for Speed* and *Hot Pursuit* are trademarks of Electronic Arts. This is an unofficial fan
project, not affiliated with or endorsed by EA. Generated builds and game assets remain
git-ignored; the running server supplies them to players from the configured game folder.
