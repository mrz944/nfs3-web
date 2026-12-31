# nfs3-webgl — architecture

Static recompilation of *Need for Speed III: Hot Pursuit* (PC, modern patch) to
WebAssembly + WebGL, following the approach of nfsu2-web / NFSU2Recomp.

The lifter runs on the host's `nfs3.exe` and three of its DLLs. The generated C, the
`.wasm` module and all game files are git-ignored. The server publishes the browser
build and the game files; browsers download the game data once and keep it in OPFS.

- [Target binary](#target-binary-analyzed-2026-11-05)
- [How it is built](#how-it-is-built)
- [Online play](#online-play)
- [Players, laps and replays](#players-laps-and-replays)
- [Debugging](#debugging)

## Target binary (analyzed 2026-11-05)

| | |
|---|---|
| File | `nfs3.exe`, 1,698,304 bytes, modern patch (English base) |
| SHA-256 | `3b0c829ef74580516942acecdb4767a6f5c8a15e917ee35346779b71654f44a0` |
| Format | PE32, ImageBase `0x400000`, entry RVA `0xF7FA0`, image size `0x653000` |
| `.code` | `0x401000`, 0x133000 bytes (~1.2 MB x86) |
| `.data`/`.bss` | `0x536000` / `0x56E000` (bss ≈ 4.7 MB) |
| `.reloc` | present → reliable pointer/jump-table discovery |

### Imports: 207 functions across 10 DLLs. This is the runtime surface we reimplement.

- **KERNEL32 (116):** files, heap, threads/events/critsec, TLS, file mapping, INI
  (`GetPrivateProfile*`), comm-port calls (serial play, which can be stubbed)
- **USER32 (50):** window/message loop, `GetAsyncKeyState`, cursor, DDE (stub)
- **WSOCK32 (25):** sockets: TCP/IP and IPX. This is the game's own network play; the browser build uses its IPX side.
- **WINMM (7):** `timeSetEvent`/`timeGetTime` multimedia timers, `PlaySoundA`
- **DINPUT (1):** `DirectInputCreateA` (COM, so the vtable gets emulated)
- GDI32 (2), ADVAPI32 (4, registry), OLE32 (1), SHELL32 (1)

There is **no DirectDraw/Direct3D/DirectSound import.** Rendering goes through
a `LoadLibrary`'d **"thrash" driver** (`drivers/<name>/*.dll`, picked by
`ThrashDriver=` in `nfs3.ini`) with a fixed 45-function C ABI:

```
init is about restore idle sync selectdisplay setvideomode createwindow
destroywindow window clearwindow flushwindow lockwindow unlockwindow
pageflip readrect writerect getwindowtexture getstate setstate clip
talloc tfree treset tupdate tupdaterect settexture
drawpoint/line/tri/quad/sprite (+ strip / fan / mesh variants)
```

Audio goes through `eacsnd.dll`, EA's sound library, which plays through DirectSound.

## How it is built

`build.sh` lifts and makes the native Linux build, `build-web.sh` the browser build (Emscripten).
Both compile the same generated C and the same runtime.

1. **Lifter** (`tools/lift.py`, with `discover.py` and `pe.py`; Python + Capstone). It walks every
   function reachable from the entry point, exports, relocations and jump tables, and writes each
   as a C function. Guest registers and flags are C locals there, so the compiler can optimise
   them; the x87 stack is emulated. Guest memory is one flat array, mapped at the PE's virtual addresses. Each module gets a base of its own:

   | Module | Functions | What it is |
   |---|---|---|
   | `nfs3.exe` | 6,347 | the game |
   | `voodoo2a.dll` | 431 | EA's Voodoo2 thrash driver (`drivers/glide3x`), the one in use |
   | `softtria.dll` | 466 | EA's software thrash driver, the first one that ran; a reference |
   | `eacsnd.dll` | 229 | EA's sound library |

   The lifter also puts in the project's **hooks**: calls to the runtime at the start of chosen
   functions (`HOOK_ENTRY`), a few reads that ask the runtime instead (`TUNE_READS`), and memory
   fences where the game counts on x86's order of stores (`FENCE_BEFORE`), which ARM doesn't keep.
   In the browser a bad memory address ends the game's thread for good. Drawing the car in the menu, where
   that has happened, runs inside a `try` (`runtime/guard.c`): that part of the picture is left out, and the
   log gets the place. `RT_BREAK=glow:3` or `car:3` forces it, `RT_BREAK_BARE=1` leaves it uncaught.
2. **Runtime** (`runtime/`, C). The Windows API the game imports: files, threads, events, timers,
   windows, registry, INI files, plus small DirectDraw, DirectSound and DirectInput. Win32 threads
   are pthreads; in the browser those are Web Workers over a `SharedArrayBuffer`, so the server
   sends the cross-origin isolation headers.
3. **Graphics.** The recompiled Voodoo2 driver talks Glide 3 to `glide.c`, which keeps the Glide
   state, emulates the texture memory and records each frame as draw batches. `gpu.c` replays the
   newest complete frame with WebGL 2 (GLES 3 natively) on the display thread: the page's main
   thread, from `requestAnimationFrame`. The game's thread never touches GL. Movies and other
   DirectDraw pictures are shown as a texture.
4. **Sound.** The recompiled `eacsnd.dll` mixes into DirectSound buffers (`dsound.c`), and an
   AudioWorklet drains them. The worklet also wakes the game's 1 ms timers, since a browser on
   Windows can't sleep for less than a 15.6 ms tick.
5. **Files.** The page downloads the game folder from the server, or a gzip pack from R2 or another CDN, into
   OPFS (`web/opfs.js`), which the runtime mounts for `CreateFileA` and friends. A completion marker
   keeps an interrupted download from being taken for a ready game.
   The runtime keeps the game's current folder (`SetCurrentDirectoryA`, `runtime/kernel32.c`).
   Relative paths in the file calls start there. The game lists its saved replays, ghosts,
   knockouts and tournaments after `SetCurrentDirectoryA(".\fedata\save\")`.
6. **Input.** Keyboard, mouse, and controllers as DirectInput joysticks (the Gamepad API, polled every frame).
   The page picks which device drives (`padRank` in `web/main.js`: a wheel, then controllers; a headset, a
   gear stick or pedals alone don't), finds a wheel's pedals by where they rest (`pedalAxes`), and adds pedals
   with a plug of their own to controller 1 (`addPedals`).
   **Rumble:** the game itself has none here. `shake_watch` (`runtime/game.c`) works out from the player's
   car's motion how hard it was hit and how much it slides, and the page plays that on the controller (`padBuzz`).
   **Touch controls** (`web/main.js`): the thumb stick, tilt and buttons reach
   the game as a controller (like a gamepad: steering on X, gas and brake on Y,
   the rest as its default joystick buttons), and each also sends its key, since
   the menus only listen to the keyboard. A finger on the picture is the mouse.
7. **Changes to the game** (`runtime/game.c`): bonus cars and track unlocked, instant steering, the
   smarter automatic gearbox, speedrun tuning. Each is explained there with the addresses it uses.

OpenNFS (format parsers for FRD/COL/FCE/QFS/VIV) is a reference for the data formats; the game
logic comes from the recompiled exe.

## Online play

Online play uses the game's **IPX** mode, its LAN game browser. A room on the server is a virtual
LAN: `runtime/net.c` gives the game WSOCK32 IPX sockets, and the page carries the packets.

### The game's own netcode

Host-relayed lockstep, 32 steps a second. Each client sends its controls to the host (16 bytes),
the host bundles everyone's (43 bytes) and sends the bundle to all, and every machine simulates all cars
from those. A step runs only when everyone's controls for it are in, so one late packet stops
every game, and a client's own press takes a round trip to the host.

- Packets start with `0xEA` + `add`/`rsp`/`dat`/`ola`. A `dat` packet goes on with `fe`, payload length, seq,
  ack, CRC-16 (BE), payload. A client's controls: `06 00` + steer, gas, brake, handbrake; a
  bundle: `06` + 8 such blocks, player k in block k. CRC: reflected, poly 0xA001 (table at
  0x566b54), init 0xFBEA, over the bytes from `fe` with the CRC bytes zero.
- Cars: pointers at 0x5efac8, car k = player k, then the police, traffic and AI.
- Node addresses (6 bytes) come from the relay, broadcasts go to the whole room, and SAP (socket
  0x452) handles game discovery. The game's TCP/IP mode is refused.

### Rooms, and how a race starts

- `web/relay.mjs` (mounted at `/net` by `serve.mjs`) keeps the rooms: name, optional password (salted
  SHA-256, in memory only), 2–8 players, listed or not. It also passes on WebRTC signalling, and the
  packets of players without a direct link. **Quick Race** joins the fullest listed room that is
  waiting (one whose player drives alone only if there is no other), or opens one. A room takes only players on its own build of the game.
  A dropped connection can resume its place for 20 s, and an owner who reloads the page is owner again within 90 s.
  A player who opens the game on their own while the room waits doesn't make it a racing room: the list and
  the room say they are driving alone, and their game says who came, with a button back to the room (`drawCome`
  in `web/room.js`; the page loads again, since that game can't be taken out of its race).
- `/__live` (`web/serve.mjs`) says who is around, for the start page. `web/others.mjs` adds the counts
  and the open rooms of the other games' sites, for the badges on the links to them and the More Races
  panel under Play Online: this server asks each site's own `/__live?brief`, at most every 10 s and only
  while a page is open here. A room's race comes in words (`raceText` in `web/lobby.mjs`), since a page
  doesn't know the other games' tracks. The file is the same on all four sites. `tools/otherstest.mjs` tests it.
- `web/lobby.mjs` keeps what a room says about its next race: the race settings and rules (`SPEC`),
  each player's car and Ready, chat, countdown and host. `web/room.js` draws it.
  - The countdown starts with 2 players ready: 20 s, 5 s more for each new Ready, 5 s once everyone is
    ready. The owner can hold it or start at once.
  - It waits for the owner: while they aren't ready, it only runs out after 2 minutes in which they did
    nothing in the room.
  - The host is the ready player whose slowest link to the others is the quickest, counting frame
    rate and links that go through TURN or the server. The owner can pick someone instead.
- `runtime/autopilot.c` then walks the game's own menus on every machine: the host's game creates the
  session with the room's settings, the others' find and join it, and the race starts when all are
  in. It calls the functions behind the buttons; no cursor, no clicks. A launch that hasn't become a race
  after 2 minutes is called off.
- After the race each game stays loaded and connected behind the page. The autopilot reads the
  results out of it for the room, and takes it into the next race from there.

### Links between the players

- `web/net.js` opens a WebRTC data channel to every member and falls back to the relay. The channels
  are UDP-like (unordered, no retransmits). Each message repeats the previous two packets, so a lost
  one arrives with the next (~31 ms) instead of after a resend round trip.
- `web/net-worker.js` (`?networker=1`, off by default) moves the packets off the page's main thread,
  with rings in shared memory and its own socket to the relay.
- ICE servers come from `/__ice` (`web/serve.mjs`). About a third of the direct
  links never came up (both players behind strict routers) and fell back to
  this server, far from many players. With a Cloudflare TURN key in
  `build/cloudflare/turn.json` the server mints short-lived credentials for
  TURN servers on Cloudflare's edge (never the key itself) and renews them;
  without it, STUN only. `tools/turn-check.mjs` tests the key. Joining waits up
  to 2 s for the list, so links from an invite link get TURN too.
  - Each link logs the path it took once (candidate types and protocol, no
    addresses). A link that fails or isn't up after 20 s logs what ICE had:
    the candidate types, pairs and TURN errors. `?icetest` tries each STUN and
    TURN server on its own.
- **Unsteady connections** (`LinkWatch` in `net.js`): every 2 s each page looks at the longest pause
  between a player's packets in a race, and in the room at round trips well above their usual. After 3 bad looks of
  the last 8, the room and a line in the race name whose connection it is. Being far apart
  alone doesn't count.

### Car states

Each player's game is the authority for its own car, and the host's for the police, traffic and AI cars.
About 30 times a second each one sends its cars' physics state (88 bytes from car+0x98: position,
velocity, speed, orientation, spin; port 0x7ea5), and the others put it into theirs, moved ahead
by how old it is. Small position errors are taken out bit by bit, so nothing jumps. With many computer cars, half of
them go in each packet. `RT_NETSYNC=0` turns it all off.

A player's own car takes the newest steering and pedals at every step, not the ones that made
the round trip. Buttons (gear shifts) go through one by one, so no tap is lost. `RT_OWN_NEWEST=0`
turns that off.

### Smooth online (free running)

The room's setting, on by default (`RT_FREE_RUN=1` natively): **no game waits for another.** The
long comment in `runtime/net.c` has the details.

- The race loop runs up to the step at 0x560104, which grows when every player's controls are
  filed. Here each game files them all itself, 32 times a second on its own timer: its player's
  newest, and the others' as last heard. In between states the cars move on under the game's own physics.
- The states carry a tail for this: the player's controls, race clock and half step. A client keeps its clock
  at the host's, one step more or less now and then; after a freeze of over half a second it catches
  up at up to twice the speed.
- The game's own packets go on at 8 a second, to keep its connection alive and its messages (pause, end
  of the race) acknowledged.
- A player who isn't heard for 1.5 s becomes a **ghost**: drawn see-through, touching no other
  car. Heard again, it is solid as soon as no car is close.
- The race ends on each computer by itself. The game used to wait there for everybody, up to two
  minutes, with a standing picture; now it goes on after 3 seconds, and those still driving see
  the player as a ghost.
- The price: two games can disagree for a moment about where a car is, and each player's own
  computer decides when that player crossed the line.

### In step (Smooth online off)

The game's own lockstep, with a **steady beat** (`RT_PACE=buffer_ms[:standin_ms]`, default 40:250,
0 = off). The pacer hands the host's stream to the game a little behind the arrivals, through a
jitter buffer that grows and shrinks. A late bundle is replaced by a stand-in made from the last
one, and the real one is dropped when it comes. The game waits only when the host is silent for
longer than the stand-in limit. The game sees the pacer's own numbering, and its acks are mapped back to the
host's numbers. In two-player races both machines do it, with stand-ins only for lost packets.

### Up to 16 cars, and the room's rules

- The game's tables have room for 16 cars, but its online set-up stops at 8. `auto_grid`
  (`runtime/autopilot.c`) fills in the police and traffic again as the room has it: at most 6
  police, 7 traffic (4 in a pursuit) and 16 cars in all.
- **Ghost players**: every game leaves out the contact between players' cars; police, traffic and AI cars
  stay solid.
- **AT+, tuning, instant steering**: where a room doesn't allow one, each player's own game leaves it
  out (`game_rules`). The game itself drops tuning online. With Smooth online on, where each game drives its
  own car, `TUNE_READS` lets it through for that car.
- **Cheat codes** (`runtime/cheats.c`): GOFAST and the GO00 to GO20 cars, which the game switches off
  online. GOFAST is put back in every game. A cheat car's number travels in unused bytes of the player's
  lobby record, and goes into that player's place on the grid the way the game's own traffic does; its
  size, sound and dashboard are set per car. Laps count on the Cheats & Mods boards.

### Pauses

Coming back from a pause, the game waits up to 20 s for every player's answer. `net_wait_players` lets
a player go at once whose page left the room, and in a Smooth online race one who has been silent
for 6 s.

### Runtime fixes that online play needed

- `GetSystemMetrics(SM_NETWORK)` must be 1, or every network option is greyed out.
- `closesocket` must wake threads blocked in `recvfrom`/`select`.
- `WaitForMultipleObjects(bWaitAll)` must not consume auto-reset events early (this also fixed an
  occasional start-up hang).

### Tests

- `node tools/lobbytest.mjs`: the rooms, against a relay of its own (joining, countdown, launch,
  results, reconnects). About a minute.
- `tools/nettest.sh`: two headless native games in one room.
- Native games join a room through the relay's raw socket (`--relay-tcp PORT|PATH`, `RT_NET=unix:PATH`)
  and race by themselves with `RT_AUTO=host|client`. `RT_NET_DELAY`, `RT_NET_JITTER`, `RT_NET_LOSS` and
  `RT_NET_GAP` make the line bad; `RT_CARLOG` logs where each game has the cars.

## Players, laps and replays

- `web/players.mjs`: players without accounts. Every browser makes a player key: 8 words from
  the EFF short word list (`web/words.js`), kept in its storage. The server gets only a hash of
  the words, and gives the player a random public id. The same words on another device are the
  same player there (Your Passphrase on the start page).
  - A name belongs to one player: compared without case or look-alike digits, held for 7 days
    after a change, 3 changes a day.
  - Lap records (`web/laps.mjs`) and the most active players are one row per player, under the
    current name. Laps from before player keys count for the player who took that name, else
    stay one row per name.
  - The boards: *Stock* (no assists, tuning or AT+), *Open* and *Cheats & Mods*, each for all cars or for
    class A, B or C (`/__laps?cls=`).
  - The relay refuses a name another player owns.
  - Analytics events, play and connection logs, room logs and session logs carry the player id.
    `/__stats` has a Players section with a lookup, and `tools/players.mjs` does the same from
    the terminal and fixes what players can't (an earlier name's laps, a lost passphrase).
- `web/replays.mjs`, `web/replay-watch.js`: the game's replay of the race each best lap was
  driven in.
  - At the end of every race that isn't online, the game writes `replay.rp3`: always 0x296f8
    bytes, a copy of the race config (0x20f0 bytes from 0x6fbb40), then the recording.
  - The page sends each lap with its race's id. When the file changes after a race with laps on
    the boards, it uploads it.
  - The server takes it only when that race's laps are this player's and the file's track,
    direction, mirror, night, weather and laps match. It keeps it gzipped, and drops replays no
    board needs after an hour.
  - A race with cheat codes typed in the menus plays back right: the codes are in the file's config copy,
    and the game turns them off again after the replay. Races with mods on send no replay.
  - The boards link it (▶ replay), and the start page puts it into the game as a saved replay
    in `fedata/save` (Load › Replays).

## Tournaments

Several races with points, under a link of their own (`/cup/<id>`) that shows how it stands while it
runs and keeps the result. `web/cups.mjs` keeps them on the server, one JSON file each in `<data>/cups/`,
written whole after every change. A player in one is their public id, not their name.

- **Online:** everyone in one race, in a room. The room is only where it is being driven right now: it
  can pause and go on in another room days later.
  - `attach()` gives the room a drive object (`room.cup`). The race settings then come from the
    tournament, the room's countdown runs to the end of the break (5 s once everyone is ready), and
    `lobby.mjs` tells it about launches, results and leavers. Rooms without one go the old way.
  - Results go by cars, not names: each game says which car is its player's (`me`, `slot`). A
    player's own game gives their time; two others that agree on another one (over 0.5 s off) win over it. Who
    left after their last lap has finished: each lap is sent as it is driven.
  - A race nobody finished (mostly the host's game was gone) is driven again by itself once, then the
    owner chooses: again, or skip. A player whose game broke off two races that day isn't picked as host.
  - A server restart pauses it. 30 days without a race end it, with the standings as they are.
- **Async:** each player drives alone, with so many tries a race, until the end date.
  - The game sets the race up by itself: `runtime/autopilot.c` role 4 (natively `RT_AUTO=alone`). The room's
    rules hold there too, there is no Restart in the pause menu, and the player's own menu settings come
    back once the results are left. The results carry `pace`, the race clock against real time in per cent.
  - *Drive* gets a ticket for one try (`POST /__cup {do: 'drive'}`). It counts from the start line (`go`), then
    come a beat every 30 s, each lap, and the end. The server checks the laps against the race's settings
    and the clock. The page keeps a result until the server has it.
  - A crash gives the try back once per race; its owner can give back any try, or strike a time out.
  - Driving assists are off or on for everyone, as in a room, or `'pick'`: up to each player, next to their car. The
    results then carry the ones on (`as`, the laps' bits), shown as the tag AID. Rooms don't have `'pick'`.
- **On the page:** `web/cup.js` draws one, the same in the room (`room.js`), on the main page's own screen
  (`#cup=<id>`, `web/tournaments.js`) and on the small page behind the link (`web/cup.html`), which loads nothing
  of the game. `web/names.js` has the tracks and cars by name for all of them.
- **Chat:** each tournament has one (`web/cupchat.mjs`, `<data>/cups/<id>.chat.json`, the newest 200 lines; on the page
  `web/cupchat.js`), under it on both pages. Everyone who can open the page reads it; writing needs a player, with the
  limits of a room's chat. A player can delete their own lines, the tournament's owner and `owner` in `weekly.json` any.
  The page asks for new lines every 5 s, every 20 s once it is quiet. It closes a week after the end. A room's own chat is separate.
- `node tools/cuptest.mjs [points|online|break|async|dates]`: points, rooms with made-up players, what goes wrong,
  and Async and the dates on a clock of their own.
- **Dates** (`web/cupdates.mjs`), looked at every 20 s; what was sent is kept with the tournament (`told`), so
  a restart neither repeats nor forgets it.
  - *Remind me* (`web/notify.js`, on the tournament's screen, in its room and on the page behind the link): a
    notification 30 minutes before an online one goes on (its owner can set that date) and when its room
    opens, a day before an async one ends with how many races the player has left, and one with the result. It shares the
    browser's one push subscription with *Notify me when people race*; either can be on without the other.
  - The winner goes to Discord (`createNews` in `web/discord.mjs`, docs/discord.md) if the tournament is open to
    all and two players have points.
  - The weekly one: an async tournament the site makes by itself, one after another: four races, 3 tries, tracks that weren't in the last
    one, a class that changes. Only with `<data>/cups/weekly.json`:
    `{"at": "sun 21:00", "owner": "<player id>"}`. The owner may strike out times and give tries back. The start page shows it
    next to the daily race.

## Debugging

- **A page and a script of different versions** (a tab the browser brought back, or a visit during an
  update): `init()` in `web/main.js` fails, or the script doesn't start (`web/index.html`). The page then
  loads itself again, at most once a minute.
  An old script that does set up is found by its address (`?v=`) against the `X-Page-Version` header of
  `dist/build-info.json`, and Start asks once more for a newer build. Otherwise the old game script would
  get the new `nfs3.wasm`.
- **A game that can't start:** Start first looks whether the game files are still in the browser. If
  they're gone, the page loads again, downloads them and says so. `rt_fatal` prints `[rt] FATAL: ...`,
  which the page reads: it says the game stopped, and the player leaves the room.
- `RT_TRACE=<hex,...>` (lifted-function entry/return with Watcom register args), `RT_TRACE_DUMP=1`,
  `RT_VERBOSE=2|3`, `RT_ALARM=<s>` under gdb. The [README](README.md#native-build-and-debugging) lists the rest.
- `./re <pe> dis|xref|func|str|export` looks things up in the original binaries.
- `tools/prof.py` reads the sampling profiler's output (`RT_PROF=file`).
