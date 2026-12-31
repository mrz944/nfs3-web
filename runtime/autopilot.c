/* Autopilot: gets the game into the online race the page started (docs/web-lobby-plan.md,
 * section 6A) without anyone touching its menus. It does what the menus' own buttons do, by
 * calling the game's functions behind them and setting the values they set: no cursor, no clicks.
 *
 * The page (web/main.js):  rt_auto_start(role, seats, race, run)  role 1 host, 2 client, 4 a race alone; seats: players;
 *                                                       run: the page's number for this start
 *                          rt_auto_go(players)                host: start once this many are in and ready
 *                          rt_auto_leave()                    after a race, not in the next: out of its game
 *                          rt_auto_stop()                     the menus are the player's again
 *   and hears Module.onAuto(state, run): AUTO_* below, and Module.onRaceResults(json, run) after a
 *   race. run is the start's own, as the game's thread had it when it happened: a report that
 *   comes late, after the page has started another race, says which one it was about.
 * Natively: RT_AUTO=host|client, RT_AUTO_SEATS=n, RT_AUTO_RACE="track=4,laps=4,night=1",
 *   RT_AUTO_GO=ms (the host starts that long after its lobby opened). Tests of what comes after
 *   a race: RT_AUTO_FINISH=s (every player's car finishes s seconds into the race, as if it had
 *   driven its laps), RT_AUTO_AGAIN=race (the next race, from the results screen),
 *   RT_AUTO_AGAIN_AS=host|client and RT_AUTO_AGAIN_SEATS=n for it, RT_AUTO_LEAVE=1 (out of the
 *   game from the results screen instead). RT_AUTO=alone: a race alone (RT_AUTO_RACE), and after it
 *   those in RT_AUTO_AGAIN, with ; between them.
 *
 * A race alone (role 4; an Async tournament's, web/cups.mjs): Game Setup's One Player and the main
 * menu's Race are pressed the game's own way, with the race, the car and the rules put in just
 * before. What the player had there comes back once the race is over (own_keep, own_back). The
 * report is the same as online; a race started again from the pause menu says so (AUTO_RESTARTED).
 *
 * After the race (found 2026-11-28): every game shows its results screen (postgame) and stays
 * there, connected, until the page starts the next race. Then a client leaves the game and joins
 * the next host's anew; the host goes back to its own lobby, still open, and takes the next race
 * there, or leaves it when someone else hosts now or more players come than its Peer-to-Peer
 * game takes. The results screen's own Start Race / Ready to Race isn't used: see step().
 *
 * How the game's front end works (nfs3.exe with the Modern Patch; found 2026-11-20..23):
 *  - Menus: objects of 0x24 bytes in a table at 0x6040d0 (count at 0x660bb0); +0x14 points to the
 *    menu's name (fedata/menus/<name>.mnu), +0x10 is its tick, called every frame by the front
 *    end's loop (0x44b230) with eax = edx = the menu. The shown menu is at 0x559230. The tick's
 *    return value is an action code for the loop: 5 = the focused button's next menu, 6 = run the
 *    race, 9 = switch to the menu whose name 0x559224 points to (the game uses it for credits).
 *  - Host: Create Game (0x440040) asks for a name, then "Host Game" sets 0x7a22e4 (0 = Peer-to-
 *    Peer, 2 players; 1 = Client-Server, up to 8), and its Ok (0x43f7e0) calls 0x49e5f0(eax = the
 *    game's name, edx = 1) to open the session; then the lobby (mainmult).
 *  - Client: the IPX screen's tick fills the game list ([0x5f3ff0]: a 16-bit count, then [+4] ->
 *    64-byte entries, the session's address at +0x2c); Join Game (0x43fdd0) calls 0x49e800(eax ->
 *    that address); then the lobby.
 *  - Lobby: Ready to Race / Start Race is one button (0x461270): a client flips its ready flag
 *    0x6fd508; the host sets 0x6fd508 = 1 once every other player is ready (0x49ab60: at least 2
 *    players [0x7a2276], and for slots 1.. the player found in the slot table 0x7a227a has its
 *    ready byte at 0x79f5f8 + 0x60 * index). The lobby's own per-frame code sends the flags and
 *    starts the race on everyone's game.
 *  - Each player's car, gearbox and colour: apply_me(). The race settings are the player config block's fields (config.dat at 0x6fbb40), and what the
 *    host's lobby holds is sent to the others: track 0x6fd4ac, laps as an index 0x6fd4b0 (16 bits:
 *    0 = 2 laps, 1 = 4, 2 = 8; the race recounts its laps 0x6fd4b4 from it), backward 0x6fd4c0,
 *    mirrored 0x6fd4c4, night 0x6fd4c8, weather 0x6fd4cc.
 *  - Game Setup's Connect Players and Connect Players' Network (IPX) are pressed the game's own
 *    way: the focus on the button (the focused widget is 0x604ee0 + 0xbc * (menu+0x18 +
 *    menu+0x1a)), then the button press function 0x461270 with Enter, whose code 5 the loop takes
 *    to the button's next menu. Switching menus without the press (code 9) gets as far as the
 *    lobby, but the race then runs on each machine against the computer only (7-8 packets per 2 s
 *    instead of ~120).
 *  - The calls are made from inside the loop: the autopilot puts its own tick (a runtime thunk) on
 *    the shown menu, which runs the menu's real tick first and then the autopilot's step.
 */
#define _GNU_SOURCE
#include "rt.h"
#include "cpu.h"
#include <string.h>
#include <strings.h>
#include <stdlib.h>
#include <time.h>
#include <stdio.h>
#include <pthread.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

#define CUR_MENU     0x559230u
#define PENDING_MENU 0x559224u
#define MENU_TABLE   0x6040d0u
#define MENU_COUNT   0x660bb0u
#define MENU_SIZE    0x24u
#define PLAYER_NAME  0x6fd2fcu     /* config block +0x17bc: the player's name, also the game's name */
#define READY_FLAG   0x6fd508u

void call_indirect(CPU *c, uint32_t t);
static double now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

static const char *menu_name(uint32_t m) {
    static char name[16];
    name[0] = 0;
    if (m < 0x400000u || m >= GUEST_SIZE - 0x20) return name;
    uint32_t s = RD32(m + 0x14);
    if (s < 0x400000u || s >= GUEST_SIZE - 16) return name;
    int i = 0;
    for (; i < 15; i++) { uint8_t ch = RD8(s + (uint32_t)i); if (ch < 32 || ch > 126) break; name[i] = (char)ch; }
    name[i] = 0;
    return name;
}
/* the shown menu's name ("setup", "connect", "ipx", "mainmult", "pause" in a race, ...), or "" */
const char *auto_menu(void) { return menu_name(RD32(CUR_MENU)); }
static uint32_t menu_by_name(const char *n) {
    uint32_t count = RD32(MENU_COUNT);
    for (uint32_t i = 0; i < count && i < 256; i++) {
        uint32_t m = MENU_TABLE + i * MENU_SIZE;
        char name[16]; snprintf(name, sizeof name, "%s", menu_name(m));
        if (!strcasecmp(name, n)) return m;
    }
    return 0;
}

/* a short string in guest memory (for calls that take a name); a few slots, reused */
static uint32_t scratch_str(const char *s) {
    static uint32_t buf[4]; static int k;
    extern uint32_t galloc(uint32_t n);
    int i = k++ & 3;
    if (!buf[i]) buf[i] = galloc(64);
    snprintf((char *)(G + buf[i]), 64, "%s", s);
    return buf[i];
}
/* a game function, Watcom style (eax, edx, ebx, ecx), from inside the game's own call chain */
static uint32_t gcall(CPU *c, uint32_t fn, uint32_t eax, uint32_t edx, uint32_t ebx, uint32_t ecx) {
    uint32_t save[8]; memcpy(save, c->r, sizeof save);
    uint32_t fl[5] = { c->cf, c->zf, c->sf, c->of, c->pf };
    c->r[EAX] = eax; c->r[EDX] = edx; c->r[EBX] = ebx; c->r[ECX] = ecx;
    PUSH32(RET_SENTINEL);
    call_indirect(c, fn);
    uint32_t ret = c->r[EAX];
    memcpy(c->r, save, sizeof save);
    c->cf = fl[0]; c->zf = fl[1]; c->sf = fl[2]; c->of = fl[3]; c->pf = fl[4];
    return ret;
}

/* a button pressed the game's own way: the focus on it, then the press function with Enter;
 * returns the action code for the loop, or -1 when the menu has no such button */
static uint32_t focus(CPU *c, uint32_t menu, const char *codelink) {
    uint32_t w = gcall(c, 0x442a40u, menu, scratch_str(codelink), 0, 0);
    if (!w) return 0;
    int idx = (int)((w - 0x604ee0u) / 0xbcu);                       /* the focused widget: 0x604ee0 + 0xbc * (menu+0x18 + menu+0x1a) */
    WR16(menu + 0x1a, (uint16_t)(idx - (int16_t)RD16(menu + 0x18)));
    return w;
}
static int64_t press(CPU *c, uint32_t menu, const char *codelink) {
    uint32_t w = focus(c, menu, codelink);
    return w ? (int64_t)gcall(c, 0x461270u, w, 0, 0xd, 0) : -1;
}

/* ---------------------------------------------------------------- reporting */
enum { AUTO_OFF = 0, AUTO_MENUS = 1, AUTO_CREATED = 2, AUTO_JOINED = 3, AUTO_READY = 4, AUTO_RACING = 5, AUTO_LOBBY = 6, AUTO_RESULTS = 7, AUTO_RESTARTED = 8, AUTO_FAILED = 9 };
static int state;
static int run;                                   /* the page's number for the current start (rt_auto_start) */
static void report(int s) {
    if (s == state) return;
    state = s;
    rt_log("auto: state %d", s);
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({ if (Module.onAuto) Module.onAuto($0, $1); }, s, run);
#endif
}

/* ---------------------------------------------------------------- the race's settings
 * "type=0,track=4,laps=4,back=0,mirror=0,night=1,weather=0,cls=3,opp=0,skill=0,aicar=1,traffic=1,
 * abrake=0,acoll=0,atrac=0,aline=0,anav=0" (the host's), "car=diab,trans=1,color=2,free=1,cops=6,cars=4,
 * ghosts=0,at=1,tune=1,inst=1" (everyone's; free: the race doesn't wait for the network, ghosts: players
 * drive through each other, runtime/net.c; cops, cars: police and traffic, auto_grid; at, tune, inst: AT+,
 * speedrun tuning and instant steering allowed, runtime/game.c; and with cheat codes on "fast=1",
 * "gos=1", "go=12", runtime/cheats.c).
 * The race's are the game's lists (the table at 0x5563e8: name, items, variable), each value the
 * position in its list: classLimiter 0x6fd504 (A, B, C, unlimited), oppnumber 0x6fd4d0 (none,
 * one, full grid), ai 0x6fd4f0 (normal, aggressive), opcars 0x6fd4d4 (none, class A, B, C, then
 * single cars), traffic 0x6fd4e8 (on, off), braking 0x6fd474, collision 0x6fd484, traction
 * 0x6fd488, bestline 0x6fd47c, navigator 0x6fd480 (off, on), laps 0x6fd4b0 (2, 4, 8). */
static char race_spec[512];
static char game_name[24];                        /* "game=": the name the host's game gets, the one a client joins */
static char hosted_name[24];                      /* the name of the game this game last created */
static char joined_name[24];                      /* and of the one it last joined */
static int grid_cops = -1, grid_traffic = -1;     /* "cops=", "cars=": police and traffic cars online (auto_grid); -1 as the game has it */
static int spec_int(const char *key) {
    const char *f = strstr(race_spec, key);
    while (f && f != race_spec && f[-1] != ',') f = strstr(f + 1, key);
    return f ? atoi(f + strlen(key)) : -1;
}
static void spec_game(void) {
    game_name[0] = 0;
    const char *g = strstr(race_spec, "game=");
    if (g && (g == race_spec || g[-1] == ',')) {
        int i = 0; g += 5;
        while (i < (int)sizeof game_name - 1 && g[i] && g[i] != ',') { game_name[i] = (char)((g[i] >= '0' && g[i] <= '9') || (g[i] >= 'a' && g[i] <= 'z') || (g[i] >= 'A' && g[i] <= 'Z') ? g[i] : '_'); i++; }
        game_name[i] = 0;
    }
    const char *f = strstr(race_spec, "free=");
    if (f && (f == race_spec || f[-1] == ',')) { extern void net_free_run(int on); net_free_run(atoi(f + 5)); }
    grid_cops = spec_int("cops="); grid_traffic = spec_int("cars=");
    extern void game_rules(int off); extern void net_ghost_players(int on);
    game_rules((spec_int("inst=") == 0 ? 1 : 0) | (spec_int("at=") == 0 ? 2 : 0) | (spec_int("tune=") == 0 ? 4 : 0));
    net_ghost_players(spec_int("ghosts=") == 1);
    extern void cheats_race(int f, int allowed, int car); cheats_race(spec_int("fast="), spec_int("gos="), spec_int("go="));
}
/* More police and traffic online. The game's car table, slots (0x6fd52c, 0x6c each) and car blocks
 * (0x5e1120, 0x5eabe0) have room for 16 cars, and Hot Pursuit alone uses 12 (two racers, 6 police,
 * 4 traffic). Online its set-up (0x474640 for a pursuit, 0x473bf0 for a single race) stops at 8:
 * police 8 - traffic - players, 6 at most; traffic one car, and only with fewer than 4 players. So 7
 * players had one police car and 8 had none. Here, called when the slots are filled (0x473b70, its
 * callers' return addresses below), the police and traffic after the racers are filled in again as
 * the room has it ("cops=6,cars=2" in the race line, everyone's: each game sets up its own grid).
 * Kept to what the game has alone: 6 police, 7 traffic (4 in a pursuit), 16 cars in all. */
static int alone;                                 /* a race alone is being started or driven (role 4) */
int auto_alone(void) { return alone; }
int auto_grid(CPU *c) {
    enum { SLOTS = 0x6fd52c, SLOT = 0x6c };
    uint32_t from = RD32(c->r[ESP]); int pursuit = from == 0x474c3au;
    { extern void cheats_grid(int online_race), laps_new_race(void); laps_new_race(); cheats_grid((pursuit || from == 0x473ea8u) && (RD32(0x6fd3b0u) >= 2 || alone)); }
    { extern void game_alone_grid(void); if (alone) game_alone_grid(); }
    if ((!pursuit && from != 0x473ea8u) || (RD32(0x6fd3b0u) < 2 && !alone) || (grid_cops < 0 && grid_traffic < 0)) return 0;
    int racers = (int)(RD32(0x6fd518u) + RD32(0x6fd51cu) + RD32(0x6fd520u));
    int cops = pursuit ? (int)RD32(0x6fd524u) : 0, traffic = (int)RD32(0x6fd528u);
    if (pursuit && grid_cops >= 0 && !RD32(0x6fd51cu)) cops = grid_cops > 6 ? 6 : grid_cops;       /* (a player in a police car: the game's own, they are the police) */
    if (grid_traffic >= 0) traffic = grid_traffic > (pursuit ? 4 : 7) ? (pursuit ? 4 : 7) : grid_traffic;
    if (racers + cops > 16) cops = 16 - racers;
    if (racers + cops + traffic > 16) traffic = 16 - racers - cops;
    int k = racers;
    for (int i = 0; i < cops; i++, k++) gcall(c, 0x473890u, SLOTS + SLOT * (uint32_t)k, (uint32_t)k, (i & 3) == 0, 0);
    for (int i = 0; i < traffic; i++, k++) gcall(c, 0x473a70u, SLOTS + SLOT * (uint32_t)k, (uint32_t)k, 0, 0);
    if (pursuit) WR32(0x6fd524u, (uint32_t)cops);
    WR32(0x6fd528u, (uint32_t)traffic); WR32(0x6fd4e8u, traffic ? 0u : 1u); WR32(0x6fd510u, (uint32_t)k);
    rt_log("auto: grid: %d racers, %d police, %d traffic", racers, cops, traffic);
    return 0;
}
static void apply_race(void) {
    static const struct { const char *key; uint32_t addr; } F[] = {
        {"track", 0x6fd4acu}, {"back", 0x6fd4c0u}, {"mirror", 0x6fd4c4u}, {"night", 0x6fd4c8u}, {"weather", 0x6fd4ccu},
        {"cls", 0x6fd504u}, {"opp", 0x6fd4d0u}, {"skill", 0x6fd4f0u}, {"aicar", 0x6fd4d4u}, {"traffic", 0x6fd4e8u},
        {"abrake", 0x6fd474u}, {"acoll", 0x6fd484u}, {"atrac", 0x6fd488u}, {"aline", 0x6fd47cu}, {"anav", 0x6fd480u},
    };
    char buf[512]; snprintf(buf, sizeof buf, "%s", race_spec);
    for (char *tok = strtok(buf, ","); tok; tok = strtok(NULL, ",")) {
        char *eq = strchr(tok, '='); if (!eq) continue; *eq = 0;
        int v = atoi(eq + 1);
        if (!strcmp(tok, "type")) {
            /* the race type (racetype 0x6fd3b8: 0 single, 1 tournament, 2 knockout, 3 hot pursuit)
             * and the lobby's list of them (multracetype 0x5556d8: single, hot pursuit, knockout
             * beginner/expert, tournament beginner/expert), which 0x440390/0x440160 keep in step.
             * In Hot Pursuit the AI opponent settings don't count: the players race, AI cops chase
             * (tested natively 2026-11-28, Hometown and Empire City). */
            uint32_t t = v == 3 ? 3u : 0u;
            WR32(0x6fd3b8u, t); WR32(0x5556d8u, t == 3 ? 1u : 0u);
            continue;
        }
        if (!strcmp(tok, "laps")) {
            int idx = v >= 8 ? 2 : v >= 4 ? 1 : 0;
            WR16(0x6fd4b0u, (uint16_t)idx); WR32(0x6fd4b4u, (uint32_t)(idx == 2 ? 8 : idx == 1 ? 4 : 2));
            continue;
        }
        for (size_t i = 0; i < sizeof F / sizeof *F; i++) if (!strcmp(tok, F[i].key)) WR32(F[i].addr, (uint32_t)v);
    }
    rt_log("auto: race set: %s", race_spec);
}
static int own_kept; static uint32_t own_car, own_color;   /* a race alone: the player's own settings are kept; the car whose colour was changed, its colour before (own_back) */
/* the player's car (cars 0x6fd2bc: the car list's index; the car records, 0x439a50(index), have
 * the car's folder name at +0x110), gearbox (trans 0x6fd2d4: manual, automatic) and colour (the
 * Colour button: 0x439760(car) colours, 0x4397d0(car, player 0, index) sets one) */
static void apply_me(CPU *c) {
    char buf[512]; snprintf(buf, sizeof buf, "%s", race_spec);
    int car = -1, trans = -1, color = -1;
    for (char *tok = strtok(buf, ","); tok; tok = strtok(NULL, ",")) {
        char *eq = strchr(tok, '='); if (!eq) continue; *eq = 0;
        if (!strcmp(tok, "car")) {
            for (uint32_t id = 0; id < 0x32 && car < 0; id++) {
                uint32_t r = gcall(c, 0x439a50u, id, 0, 0, 0);
                if (r && !strncasecmp((char *)(G + r + 0x110), eq + 1, 8) && !RD8(r + 0x110 + (uint32_t)strlen(eq + 1))) car = (int)id;
            }
            if (car < 0) rt_log("auto: no car %s in this game", eq + 1);
        }
        else if (!strcmp(tok, "trans")) trans = atoi(eq + 1);
        else if (!strcmp(tok, "color")) color = atoi(eq + 1);
    }
    if (car >= 0) WR32(0x6fd2bcu, (uint32_t)car);
    if (trans == 0 || trans == 1) WR32(0x6fd2d4u, (uint32_t)trans);
    uint32_t id = RD32(0x6fd2bcu);
    if (color >= 0 && color < (int)gcall(c, 0x439760u, id, 0, 0, 0)) {
        if (own_kept && own_car == 0xffffffffu) { own_car = id; own_color = gcall(c, 0x439790u, id, 0, 0, 0); }
        gcall(c, 0x4397d0u, id, 0, (uint32_t)color, 0);
    }
    { extern void cheats_mark(void); cheats_mark(); }
    rt_log("auto: my car %u, gearbox %u, colour %u", id, RD32(0x6fd2d4u), gcall(c, 0x439790u, id, 0, 0, 0));
}

/* A race alone uses the player's own menus, so what they had set there is kept, and put back when the
 * race is over: the race's settings, car, gearbox, the car's colour and typed cheat codes. */
#define CHEATS 0x6fd4fcu                          /* GOFAST 1, GO<nn> 2 and others (runtime/game.c); GO<nn>'s number after it */
static const uint32_t OWN[] = { 0x6fd3b8u, 0x5556d8u, 0x6fd4acu, 0x6fd4b0u, 0x6fd4b4u, 0x6fd4c0u, 0x6fd4c4u, 0x6fd4c8u, 0x6fd4ccu, 0x6fd504u, 0x6fd4d0u, 0x6fd4f0u,
    0x6fd4d4u, 0x6fd4e8u, 0x6fd474u, 0x6fd484u, 0x6fd488u, 0x6fd47cu, 0x6fd480u, 0x6fd2bcu, 0x6fd2d4u, CHEATS, CHEATS + 4u };
static uint32_t own[sizeof OWN / sizeof *OWN];
static void own_keep(void) {
    if (own_kept) return;
    for (size_t i = 0; i < sizeof OWN / sizeof *OWN; i++) own[i] = RD32(OWN[i]);
    own_kept = 1; own_car = 0xffffffffu;
}
static void own_back(CPU *c) {
    if (!own_kept) return;
    if (own_car != 0xffffffffu) gcall(c, 0x4397d0u, own_car, 0, own_color, 0);
    for (size_t i = 0; i < sizeof OWN / sizeof *OWN; i++) WR32(OWN[i], own[i]);
    own_kept = 0; rt_log("auto: the player's own settings are back");
}
/* the race, car, gearbox and colour for a race alone. Typed cheat codes are off: it has those of its
 * race line, as online (runtime/cheats.c) */
static void apply_alone(CPU *c) {
    own_keep();
    apply_race();
    apply_me(c);
    WR32(CHEATS, 0);
}
/* The race's results, for the page (Module.onRaceResults) and the log: each player's car, from
 * the car table (0x5efac8): +0x2bc 2 this machine's player, 1 another player, 0 none or the
 * computer; +0x1f0 its slot, +0x2c4 3 finished (4: out, busted in Hot Pursuit), +0x204 laps done,
 * +0x240 the lap times (1/64 s; for a car the game finished, its estimate for every lap),
 * +0x228 the race clock at its last progress (or the finish), +0x224 how far it got. The
 * game keeps no place: its results screen sorts the cars when it draws, so the places here are the
 * same sort, among the players: finished first by finish time, then by laps and distance. Every
 * game in the race has the same cars (lockstep), so every page gets the same results. Names:
 * the game's lobby records (0x79f5f8, 0x60 each, the name at +1), whose slots are at 0x7a227a. */
static char results_json[2048];
/* A race alone is timed by the player's own game, so the report says how fast the game ran ("pace":
 * the race clock's time in per cent of the real time that passed while it moved; 100 as it should
 * be). A game that can't keep up runs slower than real time, which makes driving easier. Counted
 * until the player's car is in, without pauses. */
#define RACE_CLOCK 0x7d3684u                      /* 1/64 s */
static double pace_real, pace_at; static uint32_t pace_clock, pace_ticks; static int pace_on;
static int pace(void) { return pace_real > 1000 ? (int)(pace_ticks * 1000.0 / 64.0 * 100.0 / pace_real + 0.5) : 0; }
static void results(void) {
    extern int net_local_car(void);
    struct { int slot, done, laps; uint32_t time, best, dist; char name[16], car[5]; } r[8];
    int n = 0, me = net_local_car();
    uint32_t race_laps = RD32(0x6fd4b4u);
    for (int k = 0; k < 8; k++) {
        uint32_t p = RD32(0x5efac8u + 4u * (uint32_t)k);
        if (!p || p >= GUEST_SIZE - 0x1000 || !RD32(p + 0x2bc)) continue;
        int slot = (int)RD32(p + 0x1f0), laps = (int)RD32(p + 0x204), st = (int)RD32(p + 0x2c4);
        r[n].slot = slot; r[n].done = st == 3 ? 1 : st == 4 ? -1 : 0; r[n].laps = laps; r[n].dist = RD32(p + 0x224);
        r[n].time = 0; r[n].best = 0;
        /* a car still racing when the players are all in is finished by the game (0x4ce7a3): it
         * estimates the car's time from how far it got (0x4ce5a0) and fills in the laps it hadn't
         * driven, but +0x204 keeps the laps it had. So a finished car's time is all the race's laps. */
        int timed = st == 3 ? (int)race_laps : laps;
        for (int i = 0; i < timed && i < 8; i++) { uint32_t lt = RD32(p + 0x240 + 4u * (uint32_t)i); r[n].time += lt; if (lt && (!r[n].best || lt < r[n].best)) r[n].best = lt; }
        uint32_t code = RD32(p + 0x1e4); memcpy(r[n].car, &code, 4); r[n].car[4] = 0;
        { extern int cheat_car(int k); int go = cheat_car(slot); if (go >= 0) snprintf(r[n].car, sizeof r[n].car, "go%02d", go); }
        for (int i = 0; i < 4; i++) if (r[n].car[i] < 33 || r[n].car[i] > 126 || r[n].car[i] == '"' || r[n].car[i] == '\\') r[n].car[i] = '?';
        r[n].name[0] = 0;
        for (int i = 0; i < 8; i++) if ((int16_t)RD16(0x7a227au + 2u * (uint32_t)i) == slot) {
            int j = 0; for (; j < 15; j++) { uint8_t ch = RD8(0x79f5f9u + 0x60u * (uint32_t)i + (uint32_t)j); if (!ch) break; r[n].name[j] = ch < 32 || ch == '"' || ch == '\\' ? '?' : (char)ch; }
            r[n].name[j] = 0; break;
        }
        n++;
    }
    for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) {   /* finished by time, then the others by laps and distance */
        int sw = r[j].done == 1 && r[i].done != 1 ? 1 : r[i].done == 1 && r[j].done != 1 ? 0
               : r[i].done == 1 ? r[j].time < r[i].time
               : r[j].done != r[i].done ? r[j].done > r[i].done : r[j].laps != r[i].laps ? r[j].laps > r[i].laps : r[j].dist > r[i].dist;
        if (sw) { __typeof__(r[0]) x = r[i]; r[i] = r[j]; r[j] = x; }
    }
    int k = snprintf(results_json, sizeof results_json, "{\"me\":%d,\"laps\":%u,\"type\":%u,\"track\":%u,\"players\":[", me < 0 ? 0 : me, race_laps, RD32(0x6fd3b8u), RD32(0x6fd4acu));
    if (alone) k = snprintf(results_json, sizeof results_json, "{\"me\":0,\"alone\":1,\"pace\":%d,\"laps\":%u,\"type\":%u,\"track\":%u,\"players\":[", pace(), race_laps, RD32(0x6fd3b8u), RD32(0x6fd4acu));
    for (int i = 0; i < n && k < (int)sizeof results_json - 160; i++)
        k += snprintf(results_json + k, sizeof results_json - (size_t)k, "%s{\"slot\":%d,\"place\":%d,\"name\":\"%s\",\"car\":\"%s\",\"done\":%d,\"laps\":%d,\"time\":%u,\"best\":%u}",
                      i ? "," : "", r[i].slot, i + 1, r[i].name, r[i].car, r[i].done, r[i].laps, r[i].time, r[i].best);
    snprintf(results_json + k, sizeof results_json - (size_t)k, "]}");
    rt_log("auto: results %s", results_json);
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({ if (Module.onRaceResults) Module.onRaceResults(UTF8ToString($0), $1); }, results_json, run);
#endif
}

/* every other player in the game's lobby is ready (what 0x49ab60 checks before Start Race) */
static int all_ready(int players) {
    int n = (int16_t)RD16(0x7a2276u);
    if (n < players || n > 8) return 0;
    for (int slot = 1; slot < n; slot++) {
        int idx = -1;
        for (int i = 0; i < 8; i++) if ((int16_t)RD16(0x7a227au + 2u * (uint32_t)i) == slot) { idx = i; break; }
        if (idx < 0 || !RD8(0x79f5f8u + 0x60u * (uint32_t)idx)) return 0;
    }
    return 1;
}

/* ---------------------------------------------------------------- the walk */
static int cmd_pending(void);                     /* a page command waits (below) */
static int role;                                  /* 0 not yet, -1 off, 1 host, 2 client, 3 leaving the last race's game, 4 a race alone */
static int seats = 2;                             /* players in the race */
static int go_players;                            /* host: minimum players to start with, 0 until the page says go */
static double go_after;                           /* natively: RT_AUTO_GO=ms in the game's lobby */
static double finish_at, finish_after;           /* RT_AUTO_FINISH=s: every player finishes then (tests; the page never sets it) */
static int raced;                                 /* the race has started */
static char step_menu[16]; static double menu_since; static int tries;
static double next_try;

static uint32_t to_menu(const char *name) {      /* action code 9 with the menu's name pending (0: unknown menu) */
    uint32_t m = menu_by_name(name);
    if (!m) { rt_log("auto: no %s menu", name); return 0; }
    WR32(PENDING_MENU, RD32(m + 0x14));
    return 9;
}

/* The game's lobby (mainmult) shown is the right one for this start: as host, a game this one
 * created (0x7a22da: this machine hosts), under this race's name, of the kind the seats need; as
 * client, another's game, the one with this race's name. Anything else is the lobby of a race
 * before (one the room called off, say), which step() leaves first. */
static int right_lobby(void) {
    int host = RD16(0x7a22dau) != 0;
    if (role == 1) return host && (!game_name[0] || !strcmp(hosted_name, game_name)) && !(seats > 2 && !RD32(0x7a22e4u));
    if (role == 2) return !host && (!game_name[0] || !strcmp(joined_name, game_name));
    return 0;
}

/* the step for the shown menu, from inside its tick; returns an action code for the loop (0: none) */
static void begin(int r, int n, const char *race, int rn);
void rt_auto_start(int r, int n, const char *race, int rn);
static char again[1024];                          /* natively: RT_AUTO_AGAIN=race, raced after the first */
static int again_as, again_seats, redone;          /* natively: RT_AUTO_AGAIN_AS=host|client, RT_AUTO_AGAIN_SEATS=n for it */
/* a race alone: Game Setup, its One Player button, the main menu, its Race button. From an online
 * race's results: out of that game first, as in step(). */
static uint32_t step_alone(CPU *c, uint32_t menu, const char *m, double t) {
    if (tries++ >= 5) { if (tries < 8) { rt_log("auto: alone: stuck on %s", m); report(AUTO_FAILED); own_back(c); alone = 0; role = -1; } return 0; }
    next_try = t + 2000;
    if (!strcmp(m, "postgame")) {
        if (RD32(0x6fd3b0u) >= 2 && !RD16(0x7a22dau)) gcall(c, 0x44e4c0u, 0, 0, 0, 0);
        return 0xb;                                                  /* to Game Setup (or, a host, to its lobby) */
    }
    if (!strcmp(m, "mainmult")) return 4;                            /* a lobby from before: out of it */
    if (!strcmp(m, "setup")) {
        /* the One Player button (0x452f20): one player, not split, not online, this machine the host;
         * then a box asks for the kind of race, and its answer (0x452ac0) sets it and gives code 5,
         * the button's next menu. The race's own settings set the kind. */
        if (!focus(c, menu, "SETUP_ONEPLAYERBUTTON")) return 0;
        own_keep();
        WR32(0x6fd3b0u, 0); WR32(0x6fd50cu, 0); WR32(0x7a22e0u, 0); WR16(0x7a22dau, 1);
        apply_race();
        return 5;
    }
    if (strcmp(m, "main")) { rt_log("auto: alone: to setup from %s", m); return to_menu("setup"); }
    apply_alone(c);
    int64_t code = press(c, menu, "racenow");
    rt_log("auto: alone: pressed Race -> %d", (int)code);
    return code > 0 ? (uint32_t)code : 0;
}
static uint32_t step(CPU *c, uint32_t menu) {
    const char *m = menu_name(menu);
    double t = now_ms();
    int lobby = !strcmp(m, "mainmult");
    if (strcmp(m, step_menu)) {                                      /* the real menu tick has already run */
        if (role != 4 && role != 3 && (!step_menu[0] || lobby)) apply_me(c);        /* my car, before the lobby sends it (3: leaving, the car stays the player's) */
        snprintf(step_menu, sizeof step_menu, "%s", m); menu_since = t; tries = 0;
        next_try = t;
        if (lobby && right_lobby()) {                                /* (else: left below, then created or joined anew) */
            report(role == 1 ? AUTO_CREATED : AUTO_JOINED);
            if (role == 1 && race_spec[0]) apply_race();             /* the host's lobby holds the race; the others get it */
        }
    }
    if (t < next_try) return 0;
    /* natively (tests): RT_AUTO_REDO=ms: the race called off after that long in the lobby, and the
     * next one (RT_AUTO_AGAIN, RT_AUTO_AGAIN_AS) started, as the page does for a new launch */
    if (!strcmp(m, "mainmult") && !raced && again[0] && getenv("RT_AUTO_REDO") && t - menu_since > atof(getenv("RT_AUTO_REDO")) && role > 0 && !redone) {
        redone = 1; rt_log("auto: (test) the race is off, the next one");
        rt_auto_start(again_as ? again_as : role, again_seats ? again_seats : seats, again, run + 1);
        return 0;
    }

    if (role == 4) return step_alone(c, menu, m, t);
    if (!strcmp(m, "postgame")) {                                    /* after a race: out of the results screen */
        /* It has the lobby's Ready to Race / Start Race, but only the lobby (mainmult's tick,
         * 0x4415f2 -> 0x49a520) sends a player's car, gearbox and ready flag, and after a race the
         * front end has the results screens only, no lobby to switch to. So: what its Back does
         * once "Quit Race?" says Ok (0x44e600, 0x44e510): a client leaves the game (0x44e4c0 ->
         * 0x4a65e0), then code 11 (to Game Setup). The host's 0x44e4c0 tells every player the race
         * is over (0x4a6a10) and waits for each to answer, which a player still on its results
         * screen never does: the host only goes back (code 11 takes it to its lobby, the game
         * still open), and leaves that if it must (below). */
        if (tries++) return 0;
        int host = RD16(0x7a22dau) != 0;
        if (!host) gcall(c, 0x44e4c0u, 0, 0, 0, 0);
        rt_log("auto: results: %s", host ? "back to my game's lobby" : "left the game");
        return 0xb;
    }
    if (!strcmp(m, "ipx") && role == 1) {                            /* host: open the session */
        if (tries++ >= 3) { rt_log("auto: couldn't create the game"); report(AUTO_FAILED); role = -1; return 0; }
        WR32(0x7a22e4u, seats > 2 ? 1u : 0u);                        /* Peer-to-Peer (2 only) or Client-Server */
        WR32(0x6fd50cu, 0); WR32(0x5f3fe8u, 0);                      /* as the Host Game box leaves them for IPX */
        /* the game's name: the race's own (game=), so a client never takes another game for it */
        uint32_t name = game_name[0] ? scratch_str(game_name) : PLAYER_NAME;
        uint32_t ok = gcall(c, 0x49e5f0u, name, 1, 0, 0);
        if (ok) snprintf(hosted_name, sizeof hosted_name, "%s", game_name);
        rt_log("auto: host: create game \"%s\" (%s) -> %u", (char *)(G + name), seats > 2 ? "client-server" : "peer-to-peer", ok);
        next_try = t + 3000;
        return ok ? to_menu("mainmult") : 0;                         /* to the game's lobby */
    }
    if (!strcmp(m, "ipx") && role == 2) {                            /* client: find this launch's session */
        if (t - menu_since > 60000) { rt_log("auto: no game to join"); report(AUTO_FAILED); role = -1; return 0; }
        /* The IPX list's refresh (0x43f220) calls the game's discovery function with
         * a 384-tick window (3 seconds). Try a half-second scan first, then use full
         * windows for higher-latency links or a host that is still starting. */
        uint32_t ticks = t - menu_since < 3000 ? 64 : 384;
        gcall(c, 0x49c0e0u, 3, 0, 0, 0);
        uint32_t list = gcall(c, 0x49e3d0u, ticks, PLAYER_NAME, 1, 0x43f1f0u);
        gcall(c, 0x49c0e0u, 0, 0, 0, 0);
        WR32(0x5f3ff0u, list);
        int n = list ? (int16_t)RD16(list) : 0;
        uint32_t e = 0;
        for (int i = 0; i < n && i < 20; i++) {
            uint32_t entry = RD32(list + 4) + 64u * (uint32_t)i;
            if (!game_name[0] || !strncmp((char *)(G + entry), game_name, sizeof game_name)) { e = entry; break; }
        }
        if (!e) { next_try = now_ms() + 250; return 0; }
        /* the search takes up to 3 s: a stop or a new start from the page meanwhile comes first
         * (next frame), and this find is not joined */
        if (cmd_pending()) { rt_log("auto: client: a command came during the search, not joining"); return 0; }
        if (tries++ >= 3) { rt_log("auto: couldn't join"); report(AUTO_FAILED); role = -1; return 0; }
        uint32_t ok = gcall(c, 0x49e800u, e + 0x2c, 0, 0, 0);
        if (ok) snprintf(joined_name, sizeof joined_name, "%s", game_name);
        rt_log("auto: client: join \"%.20s\" (%d listed) -> %u", (char *)(G + e), n, ok);
        next_try = t + 3000;
        return ok ? to_menu("mainmult") : 0;
    }
    /* a lobby this game hosts, from the race before, that is the wrong one now: another player
     * hosts, more players than its Peer-to-Peer game takes, or it hosts again but the race has
     * another game name (each launch has its own, and clients join only that): leave it, then
     * create or join */
    int renamed = role == 1 && game_name[0] && strcmp(hosted_name, game_name);
    if (lobby && RD16(0x7a22dau) && (role >= 2 || (seats > 2 && !RD32(0x7a22e4u)) || renamed)) {
        if (tries++ >= 3) { rt_log("auto: couldn't leave the old game"); report(AUTO_FAILED); role = -1; return 0; }
        next_try = t + 2000;
        /* what the lobby's Back does once its "leave?" box says Ok (0x4400d0, 0x43fcb0): code 4, back to the IPX screen */
        rt_log("auto: leave my old game (%s)", role == 3 ? "not in the next race" : role == 2 ? "another player hosts" : renamed ? "the next race's game has its own name" : "more players");
        return 4;
    }
    /* another's lobby, from a race the room called off: this player hosts the next race (it creates
     * that one's game once out of this one), or the next race's game has another name; or the page
     * says this player isn't in the next race. Leave it the same way (code 4). */
    if (lobby && !RD16(0x7a22dau) && (role == 1 || role == 3 || (role == 2 && game_name[0] && strcmp(joined_name, game_name)))) {
        if (tries++ >= 3) { rt_log("auto: couldn't leave the old game"); report(AUTO_FAILED); role = -1; return 0; }
        next_try = t + 2000;
        rt_log("auto: leave the game I joined (%s)", role == 1 ? "I host the next race" : role == 3 ? "not in the next race" : "the next race's game has its own name");
        return 4;
    }
    if (lobby && role == 2) {                       /* client: ready */
        if (!RD32(READY_FLAG)) { WR32(READY_FLAG, 1); rt_log("auto: client: ready"); }
        report(AUTO_READY);
        next_try = t + 2000;
        return 0;
    }
    if (lobby && role == 1) {                       /* host: start once the page says so and all are ready */
        if (go_players && all_ready(go_players) && !RD32(READY_FLAG)) {
            WR32(READY_FLAG, 1);
            rt_log("auto: host: start race, %d players in the game's lobby (the page asked for %d)", (int16_t)RD16(0x7a2276u), go_players);
        }
        return 0;
    }
    if (role == 3) {                                                 /* left: the menus are the player's */
        rt_log("auto: left the old game, on %s", m); role = -1; report(AUTO_LOBBY); return 0;
    }
    /* any screen before: Connect Players (its start finds the game's network providers, which
     * creating or joining a game needs), then the IPX screen */
    if (tries++ >= 3) return 0;
    next_try = t + 2000;
    /* Game Setup and Connect Players: their button is pressed the game's own way (0x461270 with
     * Enter on the widget), so whatever the button sets up happens as it would for a player */
    const char *button = !strcmp(m, "setup") ? "SETUP_CONNECTPLAYERS" : !strcmp(m, "connect") ? "ipx" : NULL;
    if (button) {
        int64_t code = press(c, menu, button);
        if (code >= 0) { rt_log("auto: pressed %s on %s -> %d", button, m, (int)code); return (uint32_t)code; }
        rt_log("auto: no %s button on %s", button, m);
    }
    const char *to = !strcmp(m, "connect") ? "ipx" : "connect";
    rt_log("auto: to %s from %s", to, m);
    return to_menu(to);
}

/* after the race: the results screen (postgame), the game parked there until the next race */
static uint32_t after(CPU *c, uint32_t menu) {
    const char *m = menu_name(menu);
    double t = now_ms();
    if (strcmp(m, step_menu)) { snprintf(step_menu, sizeof step_menu, "%s", m); menu_since = t; tries = 0; next_try = t + 3000; }
    if (t < next_try) return 0;
    next_try = t + 2000;
    (void)c;
    if (!strcmp(m, "postgame") && getenv("RT_AUTO_LEAVE") && t - menu_since > 3000 && role > 0 && role != 3) { void rt_auto_leave(void); rt_auto_leave(); return 0; }   /* natively (tests) */
    if (!strcmp(m, "postgame") && again[0] && t - menu_since > 3000) {   /* natively: RT_AUTO_AGAIN=race, the next race */
        char race[512]; snprintf(race, sizeof race, "%s", again); again[0] = 0;
        char *more = strchr(race, ';'); if (more) { snprintf(again, sizeof again, "%s", more + 1); *more = 0; }
        rt_auto_start(again_as ? again_as : role, again_seats ? again_seats : seats, race, run + 1);   /* as the page does: queued */
    }
    return 0;
}

/* the autopilot's tick, on the shown menu: the menu's own tick first, then the step */
#define HOOKS 32
static struct { uint32_t menu, orig; } hooks[HOOKS]; static int nhooks;
static uint32_t hook_thunk;
static uint32_t orig_tick(uint32_t menu) { for (int i = 0; i < nhooks; i++) if (hooks[i].menu == menu) return hooks[i].orig; return 0; }
static void hook_menu(uint32_t menu);
/* a race alone is over and its results screen left (what is there, the replay too, goes by the race's
 * settings), or an online race starts */
static int own_over(uint32_t menu) {
    const char *m = menu_name(menu);
    if (!own_kept || (role == 4 && !raced)) return 0;
    return (role > 0 && role != 4) || (strcmp(m, "postgame") && strncmp(m, "ps", 2) && strcmp(m, "pause"));
}
static uint32_t hook_tick(CPU *c, const uint32_t *a) {
    (void)a;
    uint32_t menu = c->r[EAX], orig = orig_tick(menu);
    /* The IPX tick (0x440810) scans the LAN for three seconds when its refresh
     * is due. During a launch the host creates a session and the guest runs its
     * own timed search above. Let the menu resume refreshing once the walk ends. */
    if (orig == 0x440810u && (role == 1 || role == 2) && !raced)
        WR32(0x5f3fecu, RD32(0x79c1a4u) + 1);
    uint32_t code = orig ? gcall(c, orig, menu, menu, c->r[EBX], c->r[ECX]) : 0;
    if (own_over(menu)) own_back(c);
    if (code || role <= 0) return code;
    code = raced ? after(c, menu) : step(c, menu);
    /* Hook before a menu transition: IPX can start discovery before its first frame. */
    if (code && !raced && (role == 1 || role == 2)) hook_menu(menu_by_name("ipx"));
    return code;
}
static void hook_menu(uint32_t menu) {
    if (!menu || RD32(menu + 0x10) == hook_thunk) return;
    if (!hook_thunk) hook_thunk = thunk_new("autopilot_tick", hook_tick, 0);
    int known = 0;
    for (int i = 0; i < nhooks; i++) if (hooks[i].menu == menu) { hooks[i].orig = RD32(menu + 0x10); known = 1; }
    if (!known && nhooks < HOOKS) { hooks[nhooks].menu = menu; hooks[nhooks].orig = RD32(menu + 0x10); nhooks++; }
    WR32(menu + 0x10, hook_thunk);
}
static void unhook_all(void) {
    for (int i = 0; i < nhooks; i++) if (RD32(hooks[i].menu + 0x10) == hook_thunk) WR32(hooks[i].menu + 0x10, hooks[i].orig);
    nhooks = 0;
}

static void begin(int r, int n, const char *race, int rn) {
    role = r; seats = n < 2 ? 2 : n; go_players = 0; raced = 0; step_menu[0] = 0; alone = r == 4;
    run = rn; state = -1;                         /* a new start: its first report goes out, whatever the last one said */
    snprintf(race_spec, sizeof race_spec, "%s", race ? race : "");
    spec_game();
    rt_log("auto: %s, %d players, race %s", r == 1 ? "host" : r == 4 ? "alone" : "client", r == 4 ? 1 : seats, race_spec[0] ? race_spec : "(the game's)");
    report(AUTO_MENUS);
}
static void do_leave(void) {                      /* not in the next race: out of the last one's game */
    if (!raced && role > 0) return;
    rt_log("auto: leave the last race's game"); role = 3; raced = 0; step_menu[0] = 0;
}
static void do_stop(void) { if (role > 0) rt_log("auto: stopped"); role = -1; alone = 0; report(AUTO_OFF); }

/* The page's calls come on the browser's thread while the game's thread walks the menus: each
 * becomes a command (the race copied in), and autopilot_frame() carries them out in order on the
 * game's thread, so the walk's state is only ever touched there. */
enum { CMD_START = 1, CMD_GO, CMD_LEAVE, CMD_STOP };
typedef struct { int kind, r, n, run; char race[512]; } AutoCmd;
#define NCMD 8
static AutoCmd cmds[NCMD];
static unsigned cmd_in, cmd_out;
static pthread_mutex_t cmd_mu = PTHREAD_MUTEX_INITIALIZER;
static int cmd_pending(void) {
    pthread_mutex_lock(&cmd_mu);
    int n = cmd_in != cmd_out;
    pthread_mutex_unlock(&cmd_mu);
    return n;
}
static void cmd_put(int kind, int r, int n, const char *race, int rn) {
    pthread_mutex_lock(&cmd_mu);
    if (cmd_in - cmd_out < NCMD) {
        AutoCmd *c = &cmds[cmd_in++ % NCMD];
        c->kind = kind; c->r = r; c->n = n; c->run = rn; snprintf(c->race, sizeof c->race, "%s", race ? race : "");
    } else rt_log("auto: too many commands, one dropped");
    pthread_mutex_unlock(&cmd_mu);
}
static void cmd_run(void) {
    for (;;) {
        AutoCmd c;
        pthread_mutex_lock(&cmd_mu);
        int any = cmd_out != cmd_in;
        if (any) c = cmds[cmd_out++ % NCMD];
        pthread_mutex_unlock(&cmd_mu);
        if (!any) return;
        if (c.kind == CMD_START) begin(c.r, c.n, c.race, c.run);
        else if (c.kind == CMD_GO && role == 1) go_players = c.n < 2 ? 2 : c.n;
        else if (c.kind == CMD_LEAVE) do_leave();
        else if (c.kind == CMD_STOP) do_stop();
    }
}
#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
void rt_auto_start(int r, int n, const char *race, int rn) { cmd_put(CMD_START, r, n, race, rn); }
#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
void rt_auto_go(int players) { cmd_put(CMD_GO, 0, players, NULL, 0); }
#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
void rt_auto_leave(void) { cmd_put(CMD_LEAVE, 0, 0, NULL, 0); }
#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
void rt_auto_stop(void) { cmd_put(CMD_STOP, 0, 0, NULL, 0); }

/* every frame of a race alone: how fast the game runs (pace), and no Restart in the pause menu: a
 * try is used up by it, so it is started from the page. A race started again all the same shows in
 * its clock going back (AUTO_RESTARTED). */
static void alone_frame(void) {
    uint32_t menu = RD32(CUR_MENU), clock = RD32(RACE_CLOCK); double t = now_ms();
    static int keep = -1; if (keep < 0) keep = getenv("RT_AUTO_RESTART") != NULL;       /* (tests: Restart stays) */
    for (int i = (int16_t)RD16(menu + 0x18), n = 0; !keep && i >= 0 && n < 40; i++, n++) {       /* its widgets, as 0x442a40 looks through them */
        uint32_t w = 0x604ee0u + 0xbcu * (uint32_t)i; if (w >= GUEST_SIZE - 0x1000 || !RD32(w)) break;
        uint32_t s = RD32(w + 0x10); if (s && s < GUEST_SIZE - 32 && !strcmp((char *)G + s, "PSE_RESTART") && !(RD8(w + 4) & 1)) { WR8(w + 4, RD8(w + 4) | 1); rt_log("auto: alone: no Restart in the pause menu"); }
    }
    if (!pace_on) {                                                  /* the clock may still be the last race's */
        if (clock < 64) { pace_on = 1; pace_clock = clock; pace_at = t; pace_real = 0; pace_ticks = 0; }
        return;
    }
    if (clock + 64 < pace_clock) { rt_log("auto: alone: the race was started again"); report(AUTO_RESTARTED); pace_real = 0; pace_ticks = 0; pace_clock = clock; pace_at = t; report(AUTO_RACING); }
    uint32_t car = 0; for (uint32_t k = 0; k < 8 && !car; k++) { uint32_t p = RD32(0x5efac8u + 4u * k); if (p && p < GUEST_SIZE - 0x1000 && RD32(p + 0x1f0) == 0) car = p; }
    if (clock > pace_clock && !(car && RD32(car + 0x2c4) == 3)) { double dt = t - pace_at; pace_real += dt > 500 ? 500 : dt; pace_ticks += clock - pace_clock; }
    pace_clock = clock; pace_at = t;
}
/* every frame (game_frame, on the game's thread): watch the menus, hook the shown one */
void autopilot_frame(void) {
    static int env_read;
    if (!env_read) {                                                 /* (tests, also with the page's autopilot) */
        env_read = 1;
        if (getenv("RT_AUTO_FINISH")) finish_after = atof(getenv("RT_AUTO_FINISH"));
    }
    cmd_run();
    static char last[16] = "?";
    const char *m = auto_menu();
    if (strcmp(m, last)) {
        rt_log("auto: menu %s", m[0] ? m : "(none)"); snprintf(last, sizeof last, "%s", m);
        if (!strcmp(m, "pause") && role > 0)                         /* the race is loaded */
        {
            rt_log("auto: racing type=%u track=%u laps=%u back=%u mirror=%u night=%u weather=%u class=%u opp=%u skill=%u aicar=%u traffic=%u", RD32(0x6fd3b8u), RD32(0x6fd4acu), RD32(0x6fd4b4u),
                   RD32(0x6fd4c0u), RD32(0x6fd4c4u), RD32(0x6fd4c8u), RD32(0x6fd4ccu), RD32(0x6fd504u), RD32(0x6fd4d0u), RD32(0x6fd4f0u), RD32(0x6fd4d4u), RD32(0x6fd4e8u));
            char w[200]; int k = 0;                                  /* the lobby's players: car, gearbox (records at 0x79f5f8, 0x60 each) */
            for (int i = 0; i < (int16_t)RD16(0x7a2276u) && i < 8; i++) k += snprintf(w + k, sizeof w - (size_t)k, "[%d: car %u gearbox %u] ", i, RD8(0x79f604u + 0x60u * (uint32_t)i), RD8(0x79f605u + 0x60u * (uint32_t)i));
            rt_log("auto: players %s", w);
        }
    }
    if (!role) {                                                     /* natively: RT_AUTO */
        const char *e = getenv("RT_AUTO");
        role = -1;
        if (e && (!strcmp(e, "host") || !strcmp(e, "client") || !strcmp(e, "alone"))) {
            if (getenv("RT_AUTO_GO")) go_after = atof(getenv("RT_AUTO_GO"));
            if (getenv("RT_AUTO_AGAIN")) snprintf(again, sizeof again, "%s", getenv("RT_AUTO_AGAIN"));
            if (getenv("RT_AUTO_AGAIN_AS") && *getenv("RT_AUTO_AGAIN_AS")) again_as = !strcmp(getenv("RT_AUTO_AGAIN_AS"), "host") ? 1 : 2;
            if (getenv("RT_AUTO_AGAIN_SEATS")) again_seats = atoi(getenv("RT_AUTO_AGAIN_SEATS"));
            begin(!strcmp(e, "host") ? 1 : !strcmp(e, "alone") ? 4 : 2, getenv("RT_AUTO_SEATS") ? atoi(getenv("RT_AUTO_SEATS")) : 2, getenv("RT_AUTO_RACE"), 1);
        }
    }
    if (role <= 0) {
        if (own_kept && m[0] && strcmp(m, "pause")) hook_menu(RD32(CUR_MENU));      /* (stopped after a race alone: own_over) */
        else if (nhooks) unhook_all();
        return;
    }
    if (!m[0]) return;
    if (finish_at > 0 && !strcmp(m, "pause") && RD32(0x7d3684u) >= (uint32_t)(finish_at * 64)) {   /* natively: RT_AUTO_FINISH=s, every player finishes then (tests) */
        finish_at = 0;
        uint32_t clock = RD32(0x7d3684u), laps = RD32(0x6fd4b4u);
        for (int k = 0; k < 8; k++) {                                /* as the lap code does on the last lap (0x4ce479) */
            uint32_t p = RD32(0x5efac8u + 4u * (uint32_t)k);
            if (!p || p >= GUEST_SIZE - 0x1000 || !RD32(p + 0x2bc) || RD32(p + 0x2c4) == 3) continue;   /* 0x2bc: 2 this machine's player, 1 another, 0 none */
            extern int net_player_ghost(int slot); if (net_player_ghost((int)RD32(p + 0x1f0))) continue;      /* (who left doesn't get there) */
            for (uint32_t i = 0; i < laps && i < 8; i++) WR32(p + 0x240 + 4 * i, clock / laps + (uint32_t)(7 - k) * 32);
            WR32(p + 0x204, laps); WR32(p + 0x234, laps); WR32(p + 0x228, clock + (uint32_t)(7 - k) * 32 * laps); WR32(p + 0x2c4, 3);
            WR32(p + 0x224, laps * RD32(0x5dd940u));
            rt_log("auto: test: car %d finished", k);
        }
    }
    if (!strcmp(m, "pause")) { if (!raced) { raced = 1; pace_on = 0; finish_at = finish_after; unhook_all(); report(AUTO_RACING); } if (alone) alone_frame(); return; }
    if (raced) {                                                     /* after the race: back to the game's lobby */
        if (!strcmp(m, "mainmult")) { report(AUTO_LOBBY); role = -1; rt_log("auto: back in the game's lobby, done"); return; }
        if (!strcmp(m, "postgame")) { if (state != AUTO_RESULTS) { results(); report(AUTO_RESULTS); alone = 0; } hook_menu(RD32(CUR_MENU)); }
        else if (strncmp(m, "ps", 2) && state == AUTO_RACING) { rt_log("auto: out of the race, on %s", m); report(AUTO_LOBBY); alone = 0; }
        if (own_kept) hook_menu(RD32(CUR_MENU));   /* (ps*: the pause menu's own) */
        return;
    }
    if (role == 1 && go_after > 0 && !go_players && !strcmp(m, "mainmult") && now_ms() - menu_since > go_after) { go_players = seats; rt_log("auto: go (RT_AUTO_GO), %d players", seats); }
    hook_menu(RD32(CUR_MENU));
}
