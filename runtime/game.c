/* Changes to how the game plays (NFS3 with the Modern Patch 1.6.2: the addresses are its).
 *
 * Everything unlocked from the start: the bonus track and the bonus cars the game hands out
 * for winning tournaments and the like. They live in the player config (fedata/config/config.dat,
 * loaded to 0x6fbb40): a byte of awarded cars at +0x1768 (0x6fd2a8) and the Empire City flag at
 * +0x176c (0x6fd2ac). The game tests the bits when it builds its car and track lists, sets them
 * itself when you win them, clears both for a fresh config, and saves them on exit. Setting them
 * every frame covers all of that. RT_LOCKED=1 keeps the original locks.
 *   bit 0 El Niño, 1 Mercedes CLK GTR, 2 Jaguar XJR-15, 3 Pursuit Lamborghini Diablo SV,
 *   4 Pursuit El Niño (the "... Awarded" messages, text.eng 0x1b2-0x1b9)
 *
 * Instant steering (RT_INSTANT_STEER=1, the start page's setting): the "instant steering" trick
 * players got with a joystick, for any controls. Each physics tick the game moves a car's
 * steering (car +0x51c, -128..127) toward where the controls point (+0x518) by a few steps,
 * a quarter second from centre to full lock, unless the car's player block says otherwise:
 * it reads the word at +0x24 of the block (car +0x220 -> 0x6fd52c + 0x6c * slot, in the player
 * config) and with 0 there it sets the steering to the controls at once (0x4aa262). That word
 * comes from config.dat (1 for both human slots) and, online, from the other players. It is
 * read nowhere else. So for the local players' slots it is held at 0, and config.dat is written
 * with the values the game had there, so the setting never sticks in the player's config. Not
 * while a replay plays: its player blocks are the race's (restored from the file, 0x4bcb40), so it
 * steers as it was driven.
 *
 * Smarter automatic gearbox (RT_SMART_GEARS=1, the start page's setting): the game's automatic
 * (0x4a90a0, run each physics tick for a car whose player block says automatic, +0x1c = 1) goes
 * up a gear at 7/8 of the redline and down only to the next gear, so it shifts up early, uses
 * every gear (some cars have one that pulls less than the gear above it, the Ferrari 355's 4th),
 * and comes down late out of corners. This one takes, each tick, the gear that pushes the car
 * hardest at its speed, as the engine step (0x4aaed1) works it out: the torque curve at that
 * gear's rpm (0x4a8a99) times the gear's factor (car +0x56c, ratio and efficiency), at most 10
 * in first and 8 above (the tyres' grip), and none from a gear past its redline. lift.py calls
 * game_auto_gearbox first (HOOK_ENTRY), which does the work when the car's player block has
 * GEAR_ON ('G') at +0x3f: the padding byte after the player's name (11 bytes at +0x34, the race
 * setup's copy at 0x473920) and before the tuning floats at +0x40, 0 in every block. The local
 * players' blocks get it while the setting is on, as instant steering's word, so replays (a copy
 * of the race config, player blocks and all, restored when one plays) drive it the same way for
 * anyone, and config.dat never keeps it. (It was the word at +0x08 until 2026-12-08, which the
 * game leaves alone in memory, but a replay's file has each block's 16-byte car key over +0x00..
 * +0x0f (0x4781b0, compared whole when it's loaded, 0x439990): replays lost it and drove the
 * game's own automatic, off the line the race took. web/replays.mjs puts the byte into those.)
 * Online the other players' games don't run it, but each player's game is the authority for its
 * own car (net.c). Laps driven with it carry LAP_GEARS; with the game's own automatic LAP_AUTO,
 * with the manual gearbox LAP_MANUAL.
 *
 * Speedrun tuning (RT_TUNING=1, the start page's setting): the Car Tuning a speedrun.com NFS3 guide
 * (Ewil's) gives, for any car: engine +100%, brake balance -100% (front), steering speed +100%,
 * gear ratios -100% (the highest top speed), suspension +100% (stiff), aerodynamics +100%, tyres
 * +100%, and its exceptions: gear ratios -60% on Rocky Pass and The Summit, brake balance +100%
 * on Redrock Ridge (its hairpin), tyres -100% in the rain, suspension -100% with GOFAST. The
 * Car Tuning screen keeps its sliders as 7 floats (0x5e10e0; maximum 0x55d040, minimum 0x55d05c,
 * default 0x55d024: engine 0..2, brake balance -0.2..0.2, steering 0.8..1.2, gear ratios
 * 0.85..1.15, suspension 0.5..1.5, aerodynamics 0..2, tyres 0..2), and each player's record in
 * the player config (+0x50 of the 0x6c records at 0x6fd2bc, saved in config.dat) holds the ones a
 * race uses: the race setup copies them into the player's block (+0x40, 0x473830; the defaults
 * in the modes where the game allows no tuning), which the car reads while it drives. While the
 * setting is on, the local players' blocks hold the guide's values where the game allows tuning
 * (so replays have them too), and config.dat gets the race's own. Laps driven with a block that
 * isn't the game's defaults (this setting, or the player's own Car Tuning) carry LAP_TUNED, and
 * go to the page with each slider as the screen shows it, -100..100 % from the default.
 *
 * Driving assists (the game's options; the room sets them with runtime/autopilot.c): braking
 * 0x6fd474, collision recovery 0x6fd484, traction 0x6fd488, best line 0x6fd47c, navigator
 * 0x6fd480, each 0 off or 1 on, in the race config (0x6fbb40) so in every replay too. Laps
 * driven with any on carry LAP_ASSISTS, and go to the page with which (1 braking, 2 collision
 * recovery, 4 traction, 8 best line, 16 navigator).
 *
 * The graphics options list each mode as "W x H x depth" (format at 0x538d48), the depth from
 * the Voodoo2 driver, which only did 16-bit colour. Here every frame is drawn in 32-bit colour
 * (runtime/gpu.c), so the label says 32; the mode's own depth value is left alone.
 *
 * Lap times for the start page's lap records: each car (the table at 0x5efac8, 8 pointers) counts
 * its finished laps at +0x204 and keeps each lap's time at +0x240 + 4 * lap (8 laps, in 1/64 s);
 * +0x1e4 is the car's model code ("merc"), +0x1f0 its slot. The race: track number at 0x6fd4ac,
 * then backward 0x6fd4c0, mirrored 0x6fd4c4, night 0x6fd4c8, weather 0x6fd4cc, and the race's
 * laps at 0x6fd4b4 (the count the game ends the race at, 0x4ce48b; 0x6fd4d0 is only the Single
 * Race menu's setting: 2 in a 4-lap knockout round, 0 in some modes).
 * Each lap the local player finishes goes to the page (Module.onLap), and to the log. Not while
 * a replay plays (Load > Replays, or Replay after a race): the cars drive their recorded race
 * again, laps and all. The replay state is at 0x7cda58: 0 recording (1 once its buffer is full),
 * 2 playing (set where the replay is loaded, 0x4bcb23), 4 played to the end (0x4bd0b8; the game
 * starts it over, 0x4c53a2); 0 again when a race or replay is over (0x4c48b9). */
#include "rt.h"
#include <string.h>
#include <strings.h>
#include <math.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <emscripten/threading.h>
#endif

#define AWARDED_CARS 0x6fd2a8u
#define EMPIRE_CITY 0x6fd2acu

#define PLAYER_BLOCKS 0x6fd52cu         /* 8 x 0x6c, in the player config (0x6fbb40) */
#define STEER_RAMP(k) (PLAYER_BLOCKS + 0x6cu * (uint32_t)(k) + 0x24u)
#define CONFIG_BASE 0x6fbb40u
#define SPLIT_SCREEN 0x6fd3b0u           /* 1 with two players on one screen */
static int instant = -1;
/* What a room doesn't allow in its races (the race line's "inst=0", "at=0", "tune=0", runtime/autopilot.c):
 * each player's own game leaves it out there. Races alone keep the player's settings,
 * but for a tournament's (auto_alone). */
enum { NO_INSTANT = 1, NO_GEARS = 2, NO_TUNING = 4 };
static int ruled_out;
void game_rules(int off) { if (off != ruled_out) rt_log("game: the room's rules leave out:%s%s%s%s", off & NO_INSTANT ? " instant steering" : "", off & NO_GEARS ? " AT+" : "", off & NO_TUNING ? " tuning" : "", off ? "" : " nothing"); ruled_out = off; }
extern int auto_alone(void);                     /* a tournament's race alone (runtime/autopilot.c): its rules count too */
static int left_out(int what) { extern int net_local_car(void); return (ruled_out & what) && (net_local_car() != -1 || auto_alone()); }
static int32_t steer_orig[8]; static uint8_t steer_held[8];
#define GEAR_MARK(k) (PLAYER_BLOCKS + 0x6cu * (uint32_t)(k) + 0x3fu)   /* a byte (see the top) */
#define GEAR_ON 0x47u                            /* 'G' */
#define TRANSMISSION(k) (PLAYER_BLOCKS + 0x6cu * (uint32_t)(k) + 0x1cu)   /* 1 automatic */
#define LAP_GEARS 0x20                           /* FLAG.gears in web/laps.mjs */
static int smart = -1;
static uint8_t gear_orig[8];                     /* the byte before GEAR_ON went there */
static float rdf(uint32_t a) { float f; memcpy(&f, G + a, 4); return f; }
#define TUNE_BLOCK(k) (PLAYER_BLOCKS + 0x6cu * (uint32_t)(k) + 0x40u)   /* speedrun tuning: 7 floats */
static int tuning = -1;
static float tune_orig[8][7], tune_set[7];             /* the race's values; the ones put there */
static uint8_t tune_held[8];
#define LAP_TUNED 0x100                          /* FLAG.tuned in web/laps.mjs */
#define LAP_MANUAL 0x200                         /* FLAG.manual: the car's gearbox, manual */
#define LAP_AUTO 0x400                           /* FLAG.auto: the game's own automatic (LAP_GEARS: the smarter one) */
#define LAP_ASSISTS 0x800                        /* FLAG.assists: driving assists on */
static const uint32_t assist_at[5] = {0x6fd474u, 0x6fd484u, 0x6fd488u, 0x6fd47cu, 0x6fd480u};


static void instant_steering(void) {
    if (instant < 0) { instant = getenv("RT_INSTANT_STEER") && atoi(getenv("RT_INSTANT_STEER")); if (instant) rt_log("game: instant steering"); }
    if (!instant) return;
    extern int net_local_car(void);
    int me = net_local_car();                   /* -1 offline, -2 online but not known yet */
    if (me == -2) return;
    uint32_t rs = RD32(0x7cda58u);              /* REPLAY_STATE: a replay plays as it was driven */
    if (rs == 2 || rs == 4) return;
    for (int k = 0; k < 8; k++) {
        int local = me >= 0 ? k == me : k == 0 || (k == 1 && RD32(SPLIT_SCREEN) == 1);
        if (!local) continue;
        int32_t v = (int32_t)RD32(STEER_RAMP(k));
        if (left_out(NO_INSTANT)) { if (steer_held[k] && v == 0) WR32(STEER_RAMP(k), (uint32_t)steer_orig[k]); steer_held[k] = 0; continue; }
        if (v != 0) { steer_orig[k] = v; steer_held[k] = 1; WR32(STEER_RAMP(k), 0); }
    }
}

/* the game writing fedata/config/config.dat: the bytes it puts there, at file offset pos;
 * returns a copy with the steering words the game had (NULL: write them as they are) */
uint8_t *game_config_write(const char *path, int64_t pos, const uint8_t *buf, uint32_t n) {
    size_t l = strlen(path);
    if ((instant <= 0 && smart <= 0 && tuning <= 0) || pos < 0) return NULL;
    if (l < 10 || strcasecmp(path + l - 10, "config.dat")) return NULL;
    uint8_t *out = NULL;
    for (int k = 0; k < 8; k++) {
        for (int w = 0; w < 2; w++) {                   /* the steering word, the gearbox byte */
            uint32_t addr = w ? GEAR_MARK(k) : STEER_RAMP(k);
            if (w ? RD8(addr) != GEAR_ON : !steer_held[k]) continue;
            uint32_t was = w ? gear_orig[k] : (uint32_t)steer_orig[k];
            int64_t at = (int64_t)(addr - CONFIG_BASE) - pos;
            for (int i = 0; i < (w ? 1 : 4); i++) {
                if (at + i < 0 || at + i >= n) continue;
                if (!out) { out = malloc(n); if (!out) return NULL; memcpy(out, buf, n); }
                out[at + i] = (uint8_t)(was >> (8 * i));
            }
        }
    }
    for (int k = 0; k < 8; k++) {                           /* speedrun tuning: the race's own values */
        if (!tune_held[k]) continue;
        int64_t at = (int64_t)(TUNE_BLOCK(k) - CONFIG_BASE) - pos;
        const uint8_t *own = (const uint8_t *)tune_orig[k];
        for (int i = 0; i < 28; i++) {
            if (at + i < 0 || at + i >= n) continue;
            if (!out) { out = malloc(n); if (!out) return NULL; memcpy(out, buf, n); }
            out[at + i] = own[i];
        }
    }
    return out;
}

#define CAR_TABLE 0x5efac8u
#define RACE_TRACK 0x6fd4acu
#define RACE_BACKWARD 0x6fd4c0u
#define RACE_MIRRORED 0x6fd4c4u
#define RACE_NIGHT 0x6fd4c8u
#define RACE_WEATHER 0x6fd4ccu
#define RACE_LAPS 0x6fd4b4u
#define REPLAY_STATE 0x7cda58u

/* ------------------------------------------------------------ speedrun tuning (see the top) */
static void speedrun_tune(float out[7]) {
    /* the guide's percentages, -100..100 for each slider */
    int track = (int)RD32(RACE_TRACK);
    float pct[7] = { 100, -100, 100, -100, 100, 100, 100 };
    if (track == 3 || track == 7) pct[3] = -60;              /* Rocky Pass, The Summit */
    if (track == 1) pct[1] = 100;                            /* Redrock Ridge */
    if (RD32(RACE_WEATHER)) pct[6] = -100;
    if (RD32(0x6fd4fcu) & 1) pct[4] = -100;                  /* the GOFAST cheat (CHEATS below) */
    for (int i = 0; i < 7; i++) {
        float def = rdf(0x55d024u + 4u * (uint32_t)i), hi = rdf(0x55d040u + 4u * (uint32_t)i), lo = rdf(0x55d05cu + 4u * (uint32_t)i);
        out[i] = def + (pct[i] >= 0 ? hi - def : def - lo) * pct[i] / 100.0f;
    }
}
static void tune_put(int k, const float want[7]) {
    uint8_t *blk = G + TUNE_BLOCK(k);
    if (!memcmp(blk, want, sizeof tune_set)) return;
    if (!tune_held[k] || memcmp(blk, tune_set, sizeof tune_set)) { memcpy(tune_orig[k], blk, sizeof tune_set); tune_held[k] = 1; }   /* the race's own */
    memcpy(blk, want, sizeof tune_set);
}
static int tuned_online(void) {                 /* may this player's car be tuned in this online race? */
    extern int net_free_race(void);
    return RD32(SPLIT_SCREEN) > 1 && net_free_race() && !(ruled_out & NO_TUNING);
}
/* The car physics asks here instead of reading 0x6fd3b0 where it leaves the tuning out online
 * (TUNE_READS in tools/lift.py): 1, as if alone, for this player's own car when it may be tuned.
 * The first to ask is the car's set-up before the race, which works the values into the car's
 * engine, gears and suspension: they have to be there by then, and the player's number (0x6fd4f4)
 * is, the network's roles not yet. */
uint32_t game_tune_mode(uint32_t car) {
    { extern void cheats_fast(void); cheats_fast(); }
    uint32_t mode = RD32(SPLIT_SCREEN), k = RD32(0x6fd4f4u), rs = RD32(0x7cda58u);
    if (mode <= 1 || tuning <= 0 || k > 7 || RD32(car + 0x1f0u) != k || rs == 2 || rs == 4 || !tuned_online()) return mode;
    uint32_t type = RD32(0x6fd3b8u);
    if (type == 1 || type == 2) return mode;
    float want[7]; speedrun_tune(want);
    tune_put((int)k, want); memcpy(tune_set, want, sizeof want);
    return 1;
}
static void speedrun_tuning(void) {
    if (tuning < 0) { tuning = getenv("RT_TUNING") && atoi(getenv("RT_TUNING")); if (tuning) rt_log("game: speedrun tuning"); }
    if (!tuning) return;
    extern int net_local_car(void);
    int me = net_local_car();
    if (me == -2 || (me == -1 && RD32(SPLIT_SCREEN) > 1)) return;      /* online, not known yet */
    uint32_t rs = RD32(REPLAY_STATE);
    if (rs == 2 || rs == 4) return;                          /* a replay: as it was driven */
    /* where the game allows tuning (0x473812): not online, not in modes 1 and 2 (0x6fd3b8). Online the
     * room's rules decide, and only where each game drives its own car (free running, runtime/net.c):
     * in step, the others' games would drive this car untuned */
    uint32_t mode = RD32(0x6fd3b8u);
    int allowed = (me >= 0 ? tuned_online() : RD32(SPLIT_SCREEN) <= 1 && !left_out(NO_TUNING)) && mode != 1 && mode != 2;
    float want[7]; speedrun_tune(want);
    for (int k = 0; k < 8; k++) {
        int local = me >= 0 ? k == me : k == 0 || (k == 1 && RD32(SPLIT_SCREEN) == 1);
        uint8_t *blk = G + TUNE_BLOCK(k);
        int ours = tune_held[k] && !memcmp(blk, tune_set, sizeof want);
        if (local && allowed) tune_put(k, want);
        else if (ours) { memcpy(blk, tune_orig[k], sizeof want); tune_held[k] = 0; }
    }
    memcpy(tune_set, want, sizeof want);
}

/* a tournament's race alone, its grid filled (auto_grid): where it allows no tuning, the player's own
 * Car Tuning is out too (online the game leaves it out by itself) */
void game_alone_grid(void) {
    if (!(ruled_out & NO_TUNING)) return;
    memcpy(G + TUNE_BLOCK(0), G + 0x55d024u, 7 * sizeof(float)); tune_held[0] = 0;
}

/* ------------------------------------------------- smarter automatic gearbox (see the top) */
/* how hard gear g pushes the car at speed v (m/s), as the engine step works it out; -1 past the
 * gear's redline (with a little room, the engine stops pulling there) */
static float gear_push(uint32_t car, uint32_t prm, int g, float v, float limit) {
    float rpm = fabsf(v * rdf(prm + 0x94 + 4u * (uint32_t)g));
    /* first gear pulls less near its redline than the torque says (the engine's rpm climbs slowest
     * in first, the table at 0x4a78b6): the best change to second, timed in the Ferrari 355 (0-110
     * km/h in 6.10 s, the game's automatic 6.53 s), is at 85% of the redline, 70 km/h as players
     * timed it (the speedrun.com NFS3 gearing sheet) */
    if (g == 2 && rpm > 0.85f * (float)(int32_t)RD32(prm + 0x1c4)) return -1;
    if (rpm > limit) return -1;
    float lo = (float)(int32_t)RD32(prm + 0x1c0);              /* the engine's idle */
    if (rpm < lo * 1.25f) {                                     /* too slow for this gear: first only */
        if (g != 2) return -1;
        rpm = rpm < lo ? lo : rpm;
    }
    float x = rpm * rdf(0x53dc9c);                              /* torque curve: 41 points, 256 rpm apart */
    if (x > 40) x = 40;
    if (x < 0) x = 0;
    int i = (int)x; float t0 = rdf(prm + 0x114 + 4u * (uint32_t)i);
    float t = i < 40 ? t0 + (rdf(prm + 0x118 + 4u * (uint32_t)i) - t0) * (x - (float)i) : t0;
    float f = t * rdf(car + 0x56c + 4u * (uint32_t)g), cap = g == 2 ? 10.0f : 8.0f;
    return f > cap ? cap : f;
}

int game_auto_gearbox(CPU *c) {
    uint32_t car = c->r[EAX];
    if (car < 0x400000u || car >= GUEST_SIZE - 0x1000u) return 0;
    uint32_t slot = RD32(car + 0x1f0);
    static int glog = -1; static uint8_t was[8];       /* RT_GEARLOG=1: the player's gear changes (testing) */
    if (glog < 0) glog = getenv("RT_GEARLOG") != NULL;
    if (glog && slot == 0 && RD8(car + 0x50b) != was[0]) {
        uint32_t prm = RD32(car + 0x528);
        char cc[5] = {0}; memcpy(cc, G + car + 0x1e4, 4);
        rt_log("gear %d -> %d at %.0f km/h, %.0f rpm (%s, %s)", was[0] - 1, RD8(car + 0x50b) - 1, fabsf(rdf(car + 0x5a4)) * 3.6f,
               prm ? fabsf(rdf(car + 0x5a4) * rdf(prm + 0x94 + 4u * RD8(car + 0x50b))) : 0.0f, RD8(GEAR_MARK(0)) == GEAR_ON ? "smarter" : "game's", cc);
        was[0] = RD8(car + 0x50b);
    }
    if (slot >= 8 || RD8(GEAR_MARK(slot)) != GEAR_ON) return 0;    /* the game's own */
    uint32_t prm = RD32(car + 0x528);
    if (prm < 0x400000u || prm >= GUEST_SIZE - 0x1000u) return 0;
    int g = RD8(car + 0x50b);
    if (g < 2) return 1;                     /* reverse and neutral: the game's 0x4a97cb */
    if (RD16(car + 0x510)) return 1;         /* still shifting */
    int n = (int)RD32(prm + 8), red = (int)RD32(prm + 0x1c4);
    if (n < 3 || n > 8 || red <= 0) return 0;
    static uint32_t tabled;                            /* RT_GEARLOG: the best gear at each speed, once per car */
    if (glog && slot == 0 && tabled != prm) {
        tabled = prm; char line[400]; int k = 0;
        for (int kmh = 10; kmh <= 320 && k < 380; kmh += 10) {
            float vv = kmh / 3.6f, bf = -1; int bg = 0;
            for (int h = 2; h < n; h++) { float f = gear_push(car, prm, h, vv, (float)red - 60.0f); if (f >= 0 && f >= bf) { bf = f; bg = h; } }
            if (!bg) break;
            k += snprintf(line + k, sizeof line - k, " %d:%d", kmh, bg - 1);
        }
        rt_log("gears by km/h:%s", line);
    }
    /* the top gear, as the game has it: one fewer when the gear below the last reaches the car's
     * top speed at the redline */
    int top = n - 1 - ((float)red * rdf(car + 0x544 + 4u * (uint32_t)n) > rdf(prm + 0x1c8) ? 1 : 0);
    if (g > top) top = g;
    float v = rdf(car + 0x5a4), limit = (float)red - 60.0f;
    float now = gear_push(car, prm, g, v, limit), best = now;
    int at_red = now < 0;
    int to = g;
    for (int h = 2; h <= top; h++) {         /* the gear that pushes hardest; the higher one of equals */
        if (h == g) continue;
        float f = gear_push(car, prm, h, v, h < g ? (float)red * 0.93f : limit);   /* down: not to a gear at its redline at once */
        if (f >= 0 && f >= best) { best = f; to = h; }
    }
    if (!at_red && best < now * 1.02f) to = g;   /* another gear only when it pushes clearly harder */
    if (to == g) return 1;
    /* shift as the game does: the gear before, up or down (0x50c), the shift's ticks, the sound */
    WR8(car + 0x50c, to < g ? 1 : 0);
    WR8(car + 0x50a, (uint8_t)g);
    WR8(car + 0x50b, (uint8_t)to);
    WR16(car + 0x510, RD16(prm + 0x10));
    uint32_t split = RD32(SPLIT_SCREEN);
    if (split < 2 || slot == RD32(0x6fd4f4u)) {
        uint32_t pan = split == 1 ? (slot ? 0xc000u : 0x3fffu) : 0;
        uint32_t keep[8]; memcpy(keep, c->r, sizeof keep);
        c->r[EAX] = 0xffffffffu; c->r[EDX] = 0xd; c->r[EBX] = 0; c->r[ECX] = 0;
        guest_call(c, 0x416d90u, 2, 0u, pan);
        memcpy(c->r, keep, sizeof keep);
    }
    return 1;
}

/* each frame: GEAR_ON in the local players' blocks while the setting is on, and nowhere else;
 * not while a replay plays (its blocks say how it was driven) */
static void smart_gears(void) {
    if (smart < 0) { smart = getenv("RT_SMART_GEARS") && atoi(getenv("RT_SMART_GEARS")); if (smart) rt_log("game: smarter automatic gearbox"); }
    extern int net_local_car(void);
    int me = net_local_car();
    if (me == -2) return;
    uint32_t rs = RD32(REPLAY_STATE);
    if (rs == 2 || rs == 4) return;
    for (int k = 0; k < 8; k++) {
        int local = me >= 0 ? k == me : k == 0 || (k == 1 && RD32(SPLIT_SCREEN) == 1);
        uint8_t w = RD8(GEAR_MARK(k));
        if (smart && local && !left_out(NO_GEARS)) { if (w != GEAR_ON) { gear_orig[k] = w; WR8(GEAR_MARK(k), GEAR_ON); } }
        else if (w == GEAR_ON) WR8(GEAR_MARK(k), gear_orig[k]);
    }
}
/* The cheat codes typed in the menus (0x4524e0; the codes at 0x559454, each letter + 9, the
 * handlers by the table at 0x452470) set bits here: GOFAST 1 (the player's car: torque x1.75 and
 * more, 0x4a7fcf), TDRIVE and GO<nn> 2 (drive another car, its number at 0x6fd500), MONKEY 4,
 * RUSHHOUR 8 (more traffic), BULLHORN 0x10 (sound), MADLAND 0x20. The byte is in the race config
 * (0x6fbb40), so it also goes into config.dat and every replay (offset 0x19bc). Laps driven with
 * any of them on but RUSHHOUR and BULLHORN go to the page with LAP_CHEAT in their flags: they
 * count on the cheats & mods boards only (web/laps.mjs). */
#define CHEATS 0x6fd4fcu
#define CHEATS_UNFAIR 0x27u
#define LAP_CHEAT 0x80                    /* FLAG.cheat in web/laps.mjs */
static const char *cheat_names(uint32_t c) {
    static char s[64]; s[0] = 0;
    static const char *const n[6] = {"GOFAST", "TDRIVE", "MONKEY", "RUSHHOUR", "BULLHORN", "MADLAND"};
    for (int i = 0; i < 6; i++) if (c & (1u << i)) { if (s[0]) strcat(s, " "); strcat(s, n[i]); }
    return s[0] ? s : "none";
}
static uint32_t race_cheats;              /* the cheats on at any time in this race */
extern int cheat_car(int k);              /* the player's cheat car online, -1 none (runtime/cheats.c) */
static void lap_report(uint32_t car, int lap, uint32_t ticks) {
    uint32_t code = RD32(car + 0x1e4);
    int track = (int)RD32(RACE_TRACK), laps = (int)RD32(RACE_LAPS);
    int flags = (RD32(RACE_BACKWARD) ? 1 : 0) | (RD32(RACE_MIRRORED) ? 2 : 0) | (RD32(RACE_NIGHT) ? 4 : 0) | (RD32(RACE_WEATHER) ? 8 : 0) | (instant > 0 && !left_out(NO_INSTANT) ? 16 : 0);
    char cc[5] = {0}; memcpy(cc, &code, 4);
    int go = cheat_car((int)RD32(car + 0x1f0));              /* a cheat car online: by its code, "go12" (its model is just a number) */
    if (go >= 0) { snprintf(cc, sizeof cc, "go%02d", go); memcpy(&code, cc, 4); }
    for (int i = 0; i < 4; i++) if (cc[i] < 32 || cc[i] > 126) cc[i] = '?';
    if (race_cheats & CHEATS_UNFAIR) flags |= LAP_CHEAT;
    uint32_t slot = RD32(car + 0x1f0);
    if (slot < 8) flags |= RD32(TRANSMISSION(slot)) != 1 ? LAP_MANUAL : RD8(GEAR_MARK(slot)) == GEAR_ON ? LAP_GEARS : LAP_AUTO;
    int tu[7] = {0};                                         /* the car's tuning, -100..100 per slider */
    if (slot < 8) for (int i = 0; i < 7; i++) {
        float v = rdf(TUNE_BLOCK(slot) + 4u * (uint32_t)i), def = rdf(0x55d024u + 4u * (uint32_t)i);
        float hi = rdf(0x55d040u + 4u * (uint32_t)i), lo = rdf(0x55d05cu + 4u * (uint32_t)i);
        if (fabsf(v - def) <= 1e-4f) continue;
        flags |= LAP_TUNED;
        float pct = v > def ? (hi > def ? (v - def) / (hi - def) : 0) : (def > lo ? (v - def) / (def - lo) : 0);
        tu[i] = (int)lroundf(fmaxf(-1, fminf(1, pct)) * 100);
    }
    int as = 0;                                              /* the driving assists on */
    for (int i = 0; i < 5; i++) if (RD32(assist_at[i])) as |= 1 << i;
    if (as) flags |= LAP_ASSISTS;
    rt_log("game: lap %d/%d %u:%02u.%02u (track %d, flags %#x, car %s)", lap, laps, ticks / 64 / 60, ticks / 64 % 60, ticks % 64 * 100 / 64, track, flags, cc);
    if (flags & LAP_CHEAT) rt_log("game: a lap with cheat codes on (%s): for the cheats & mods boards", cheat_names(race_cheats));
    if (flags & LAP_TUNED) rt_log("game: a tuned car: %d %d %d %d %d %d %d (%%)", tu[0], tu[1], tu[2], tu[3], tu[4], tu[5], tu[6]);
    if (as) rt_log("game: driving assists on: %#x", as);
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({ if (Module.onLap) Module.onLap($0, $1, $2, $3, $4, $5, [$6, $7, $8, $9, $10, $11, $12], $13); }, track, flags, (int)code, lap, laps, (int)ticks,
                             tu[0], tu[1], tu[2], tu[3], tu[4], tu[5], tu[6], as);
#endif
}
static uint32_t seen_car;                 /* the player's car lap_watch counts the laps of */
/* a race's grid is filled (auto_grid): what was on in the race before doesn't count for this one's
 * laps. The next race's car can be at the same address, with no lap driven in the race before */
void laps_new_race(void) { seen_car = 0; race_cheats = 0; }
static void lap_watch(void) {
    extern int net_local_car(void);
    static int done;                                       /* laps of seen_car already reported */
    static uint32_t cheats_was;
    uint32_t cheats = RD32(CHEATS) & 0xffu;
    if (cheats != cheats_was) { rt_log("game: cheat codes on: %s", cheat_names(cheats)); cheats_was = cheats; }
    race_cheats |= cheats;
    int me = net_local_car();
    if (me == -2) return;                                    /* online, own car not known yet */
    int slot = me >= 0 ? me : 0;
    if (cheat_car(slot) >= 0) cheats |= 2;                   /* online it is the player's own, not in the game's byte */
    uint32_t car = 0;
    for (int k = 0; k < 8; k++) {
        uint32_t p = RD32(CAR_TABLE + 4u * (uint32_t)k);
        if (p && p < GUEST_SIZE - 0x1000 && (int)RD32(p + 0x1f0) == slot) { car = p; break; }
    }
    if (!car) return;
    int n = (int)RD32(car + 0x204);
    if (car != seen_car) { seen_car = car; done = n; race_cheats = cheats; return; }   /* laps from before: not now */
    if (n < done) { done = n; race_cheats = cheats; }        /* a new race, or a restart */
    uint32_t rs = RD32(REPLAY_STATE);
    static uint32_t rs_was;
    if ((rs == 2 || rs == 4) != (rs_was == 2 || rs_was == 4)) rt_log("game: %s", rs == 2 || rs == 4 ? "a replay plays: its laps aren't the player's" : "the replay is over");
    rs_was = rs;
    if (rs == 2 || rs == 4) { done = n; return; }            /* a replay: its laps were driven before */
    while (done < n && done < 8) {
        uint32_t ticks = RD32(car + 0x240 + 4u * (uint32_t)done);
        if (!ticks) break;                                   /* written a moment later */
        done++;
        lap_report(car, done, ticks);
    }
}

/* The race loop's clock, for the log when the game's frames stop (gpu.c stall_watch, at each
 * thread dump and a second after it). Races froze on Android phones, the race loop (0x4c4e40,
 * called from 0x4a37d1) spinning on input polls (game_input_check below); these say which part of
 * its clock stopped:
 *   the timer callback (0x42dc60) counts its calls at 0x5efdf4, every 2nd at 0x5efdf8, every 4th
 *   at 0x5efdfc, and then wakes the input thread (0x41d7e4), which reads the controls (0x48f550)
 *   and counts the reads at 0x79c4ac. The race loop handles the reads up to 0x7d3688 (menu keys
 *   and the like). Offline the input thread files each read in the player's ring (0x4c6530:
 *   128 slots of 4 bytes per player, 0x200 apart, at 0x7d3714, a slot's "full" mark at +0x1000,
 *   the count written per player at 0x7d5718) and counts input frames at 0x560104, not while
 *   0x560108 holds them or a slot is still full. The race loop runs a physics step per half
 *   input frame (step count at 0x7d36b0, up to 2 * frames at 0x7d36ac) and draws only when it
 *   caught up (0x7d3674 is 1 when it didn't). 0x7d369c is the pause menu, 0x7a22dc a pause asked
 *   for, 0x6fd3a0 the network mode, 0x6fd3b0 split screen, 0x6fd4f4 the local player. */
#define RING_MARK(p, i) (0x7d4714u + 0x200u * (uint32_t)(p) + 4u * (uint32_t)(i))
#define RING_WRITTEN(p) (0x7d5718u + 4u * (uint32_t)(p))
#define RING_TAKEN 0x7d5714u                /* inputs the race loop took (0x4c67a0) */
#define RING_AHEAD 0x7d573cu                /* how far the input thread may run ahead (4 offline) */
#define RING_PLAYERS 0x6fd514u
#define IN_FRAMES 0x560104u
#define STEPS 0x7d36b0u
#define STEPS_TO 0x7d36acu
#define NET_MODE 0x6fd3a0u
void game_stall_state(void) {
    uint32_t me = RD32(0x6fd4f4u) & 7u, full = 0, w = RD32(RING_WRITTEN(me));
    for (uint32_t i = 0; i < 128; i++) if (RD32(RING_MARK(me, i))) full++;
    rt_log("game clock: timer %u/%u/%u reads %u handled %u | ring of player %u: written %u, taken %u, ahead %u, %u slots full, the next %s | frames %u hold %u/%u | steps %u to %u, no-draw %u | pause %u asked %u, %#x %#x | net %u split %u replay %u",
        RD32(0x5efdf4u), RD32(0x5efdf8u), RD32(0x5efdfcu), RD32(0x79c4acu), RD32(0x7d3688u),
        me, w, RD32(RING_TAKEN), RD32(RING_AHEAD), full, RD32(RING_MARK(me, w & 0x7fu)) ? "full" : "free",
        RD32(IN_FRAMES), RD32(0x560108u), RD32(0x56010cu),
        RD32(STEPS), RD32(STEPS_TO), RD32(0x7d3674u),
        RD32(0x7d369cu), (uint32_t)RD16(0x7a22dcu), RD32(0x7d36a0u), RD32(0x7d36a8u),
        RD32(NET_MODE), RD32(0x6fd3b0u), RD32(REPLAY_STATE));
}

/* Races that froze for good on Android phones (Player4351, 2026-11-30: written 1111, frames 1110,
 * steps 2222 to 2221, one slot full) had the input thread's next slot still marked full. It only
 * writes a free slot, so it dropped every input from then on, the input frames stopped and the
 * race loop waited for them forever (the pause menu still worked: it doesn't use the ring). That
 * slot held the input from 128 before, which the race loop took long ago: the input thread may
 * run at most 4 ahead (0x4c6ae0). Its mark comes back after the race loop cleared it when the
 * input thread's stores reach the race loop's core out of order: the frame count (0x4c6689)
 * before the "full" mark (0x4c65bc). An ARM CPU may do that (x86 never does), and the race loop,
 * spinning on the frame count, takes the input within nanoseconds, so it clears the mark first.
 * The game never reads a mark but there, so clearing a stale one is safe: the stall watcher
 * (gpu.c) looks every 100 ms, and when the race loop has waited with the next slot marked full
 * twice in a row without a new input, the mark goes. A frozen race becomes a ~0.2 s hitch.
 * RT_TEST_STALE_MARK=<n>: tests put a stale mark 8 slots ahead once n inputs are written;
 * RT_RING_FIX=0 leaves stale marks alone (to see the freeze). */
void game_input_check(void) {
    static uint32_t was_w[8]; static uint8_t was[8]; static unsigned cleared; static int test = -1, fix = -1;
    if (fix < 0) fix = !getenv("RT_RING_FIX") || atoi(getenv("RT_RING_FIX"));
    if (RD32(NET_MODE) > 1) return;                          /* online: no ring (0x48fa14) */
    uint32_t n = RD32(RING_PLAYERS); if (n > 8) n = 8;
    if (test < 0) test = getenv("RT_TEST_STALE_MARK") ? atoi(getenv("RT_TEST_STALE_MARK")) : 0;
    if (test > 0 && n && RD32(RING_WRITTEN(RD32(0x6fd4f4u) & 7u)) >= (uint32_t)test) {
        uint32_t me = RD32(0x6fd4f4u) & 7u, w = RD32(RING_WRITTEN(me));
        WR32(RING_MARK(me, (w + 8u) & 0x7fu), 1);
        rt_log("game: test: input slot %u of player %u marked full ahead of time (written %u)", (w + 8u) & 0x7fu, me, w);
        test = 0;
    }
    if (!fix) return;
    int waiting = RD32(STEPS) > RD32(STEPS_TO);
    for (uint32_t p = 0; p < n; p++) {
        uint32_t w = RD32(RING_WRITTEN(p)), slot = w & 0x7fu;
        if (!waiting || !RD32(RING_MARK(p, slot)) || w - RD32(RING_TAKEN) > 64u) { was[p] = 0; continue; }
        if (!was[p] || was_w[p] != w) { was[p] = 1; was_w[p] = w; continue; }
        WR32(RING_MARK(p, slot), 0);
        was[p] = 0;
        if (++cleared <= 20 || cleared % 100 == 0)
            rt_log("game: input slot %u of player %u was still marked full, its input long taken (written %u, taken %u, frames %u, steps %u to %u): cleared, the race carries on (%u so far)",
                slot, p, w, RD32(RING_TAKEN), RD32(IN_FRAMES), RD32(STEPS), RD32(STEPS_TO), cleared);
    }
}

#define MODE_LABEL 0x538d48u              /* "%d x %d x %d" */
static void mode_label(void) {
    static int done;
    if (done) return;
    done = 1;
    static const char orig[] = "%d x %d x %d", now[] = "%d x %d x 32";
    if (!memcmp(G + MODE_LABEL, orig, sizeof orig)) { memcpy(G + MODE_LABEL, now, sizeof now); rt_log("game: display modes labelled 32-bit"); }
}

/* The graphics the game starts with, once: from config.dat, or without one the defaults
 * 0x472d10 picks from the machine's rating 0x5652a4 (0..5, see x86_cpuid in core.c; 4 and up
 * is full detail). Lists 0 = most: car detail, view distance, horizon, effects; on/off: car
 * shading, chrome, projected textures (1 = projected); the screen size (0x7fff7fff = biggest). */
static void graphics_log(void) {
    static int done;
    if (done || !RD32(0x6fbc18u)) return;
    done = 1;
    rt_log("game: machine rating %u%s; car detail %u, view %u, horizon %u, effects %u, shading %u, chrome %u, projected %u, screen %#x",
           RD32(0x5652a4u), (RD8(0x7a3a58u) & 2) ? " (halved)" : "", RD32(0x6fbc1cu), RD32(0x6fbc28u), RD32(0x6fbc2cu),
           RD32(0x6fbc30u), RD32(0x6fbc20u), RD32(0x6fbc24u), RD32(0x6fbc3cu), RD32(0x6fbc18u));
}

/* The camera key goes through up to four cameras, picked in Options (0 none, 1 in car, 2 bumper,
 * 3 helicopter, 4 roof). From the factory only two are: helicopter and in car. Here the other two
 * are the roof and the bumper. Only the factory settings: a player's saved ones stay theirs. */
#define CAMERAS 0x6fbba8u                   /* four of them */
#define CAMERA_NOW(p) (0x6fbbb8u + 4u * (uint32_t)(p))
int game_default_cameras(CPU *c) {          /* in place of 0x472298 */
    static const uint32_t cams[4] = {3, 1, 4, 2};
    for (uint32_t i = 0; i < 4; i++) WR32(CAMERAS + 4u * i, cams[i]);
    WR32(0x6fd1ccu, 1); WR32(CAMERA_NOW(0), 3); WR32(CAMERA_NOW(1), 3);
    guest_call(c, 0x472300u, 0);
    return 1;
}

/* What a controller's motors should do, from how the player's car moves (64 steps a second):
 * hard for what hits it, soft for what runs through the wheels (a slide, rough ground). The peaks
 * since the page last asked (web/main.js padBuzz). Nothing in menus, a pause or a replay. */
static volatile float shake_hard, shake_soft;
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
EMSCRIPTEN_KEEPALIVE double *rt_rumble(void) { static double o[2]; o[0] = shake_hard; o[1] = shake_soft; shake_hard = shake_soft = 0; return o; }
#endif
static void shake_watch(void) {
    extern int net_local_car(void);
    static uint32_t car, was; static float v[3]; static int good;
    uint32_t step = RD32(0x7d36b0u), rs = RD32(REPLAY_STATE), p = 0; int me = net_local_car(), n = (int)(step - was);
    if (!n) return;
    was = step;
    for (int k = 0; k < 8 && !p && me != -2; k++) {
        uint32_t q = RD32(CAR_TABLE + 4u * (uint32_t)k);
        if (q >= 0x400000u && q < GUEST_SIZE - 0x1000u && (int)RD32(q + 0x1f0) == (me >= 0 ? me : 0)) p = q;
    }
    if (!p || p != car || rs == 2 || rs == 4 || n < 0 || n > 8) { car = p; good = 0; return; }
    float w[3], d[3], t = (float)n / 64.0f;
    for (int i = 0; i < 3; i++) { w[i] = rdf(p + 0xa4u + 4u * (uint32_t)i); d[i] = (w[i] - v[i]) / t; v[i] = w[i]; }
    if (good < 2) { good++; return; }
    float speed = sqrtf(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]), ahead = rdf(p + 0x5a4), hit = sqrtf(d[0] * d[0] + d[2] * d[2]), bump = fabsf(d[1]);
    float slide = speed > fabsf(ahead) ? sqrtf(speed * speed - ahead * ahead) : 0;
    static int lg = -1; if (lg < 0) lg = getenv("RT_RUMBLE_LOG") != NULL;
    /* m/s2 along the road and up: a clean lap stays under 45 and 105, walls and cars are 120 to 600,
     * a hard landing 200 to 280; sideways, fast corners reach 4 m/s without sliding */
#define PART(x, from, over) ((x) <= (from) ? 0 : (x) >= (from) + (over) ? 1.0f : ((x) - (from)) / (over))
    float a = hit > 60 ? 0.35f + 0.65f * PART(hit, 60, 400) : 0, b = bump > 110 ? 0.3f + 0.5f * PART(bump, 110, 200) : 0;
    float soft = speed < 2 ? 0 : 0.5f * PART(slide, 4.2f, 8) + 0.5f * PART(bump, 45, 150);
    if (b > a) a = b;
    if (soft > 0.6f) soft = 0.6f;
    if (a > shake_hard) shake_hard = a;
    if (soft > shake_soft) shake_soft = soft;
    if (lg) rt_log("rumble %u: %.1f m/s, hit %.1f, bump %.1f, slide %.2f -> hard %.2f soft %.2f", step, speed, hit, bump, slide, a, soft);
}

void game_frame(void) {
    { extern void autopilot_frame(void); autopilot_frame(); }   /* the online race's menus (autopilot.c) */
    mode_label();
    graphics_log();
    instant_steering();
    smart_gears();
    speedrun_tuning();
    { extern void cheats_frame(void); cheats_frame(); }
    lap_watch();
    shake_watch();
    static int locked = -1;
    if (locked < 0) { locked = getenv("RT_LOCKED") && atoi(getenv("RT_LOCKED")); if (!locked) rt_log("game: everything unlocked (bonus cars and Empire City)"); }
    if (locked) return;
    if ((RD8(AWARDED_CARS) & 0x1f) != 0x1f) WR8(AWARDED_CARS, RD8(AWARDED_CARS) | 0x1f);
    if (RD32(EMPIRE_CITY) != 1) WR32(EMPIRE_CITY, 1);
}
