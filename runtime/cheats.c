/* Cheat codes online: the room's "Cheat codes" box (web/lobby.mjs), sent to every player's game in
 * the race line: "fast=1" GOFAST, "gos=1" cheat cars allowed, "go=12" this player's cheat car
 * (GO<nn>: 0 to 16 the traffic's cars, 17 to 20 the police's; the numbers are the game's codes').
 *
 * The game turns its cheat codes off online (0x473eb9), and they are for the whole machine: GO<nn>
 * would give every car on it the same model. So:
 *  - GOFAST (bit 1 of 0x6fd4fc) is put back at each car's set-up and physics step (game_tune_mode),
 *    in everyone's game, as every game drives every player's car a little.
 *  - A cheat car is a car number of the traffic's or police's (50 to 66, 500 to 503) in the player's
 *    place on the grid (0x6fd52c, 0x6c each, the number at +0x14), as the game's own traffic has it.
 *    The other games learn of it from the player's lobby record (0x60 bytes, sent whole to everyone),
 *    in bytes the game leaves unused. The lobby itself keeps knowing the player's normal car, which
 *    also is what the race has where a game is too old to know about this.
 *  - What GO<nn> does besides the model, per car here: the body's size from the model, the engine's
 *    sound and the dashboard (as_typed). */
#include "rt.h"
#include <string.h>
#include <time.h>

enum { SLOTS = 0x6fd52c, SLOT = 0x6c, CAR_ID = 0x14, SIZE = 0x5c };                       /* the grid's places */
enum { MY_RECORD = 0x79f918, RECORDS = 0x79f5f0, RECORD = 0x60, MARK = 0x4d, MARKED = 0xC5 };   /* the lobby's records */
#define CHEATS 0x6fd4fcu                         /* the codes' bits: GOFAST 1, GO<nn> 2 (runtime/game.c) */
#define GO_CAR 0x6fd500u                         /* GO<nn>'s number */
extern int auto_alone(void);                     /* a tournament's race alone (runtime/autopilot.c): as online */
#define ONLINE() (RD32(0x6fd3b0u) >= 2 || auto_alone())

static int fast, cars_on, my_car = -1;           /* the race line's */
static int base[8] = {-1, -1, -1, -1, -1, -1, -1, -1};   /* on the grid: a cheat car's driver's normal car, -1 not one */
static double fast_at;                           /* GOFAST last put in */

static double now_s(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (double)t.tv_sec + (double)t.tv_nsec * 1e-9; }
static int go_id(int n) { return n <= 16 ? 0x32 + n : 0x1e3 + n; }
static uint32_t place(uint32_t k) { return SLOTS + SLOT * k; }

void cheats_race(int f, int allowed, int car) {
    fast = f == 1; cars_on = allowed == 1; my_car = cars_on && car >= 0 && car <= 20 ? car : -1;
    if (fast || cars_on) rt_log("cheats: %s%s%s", fast ? "GOFAST" : "", fast && cars_on ? ", " : "", cars_on ? "cheat cars" : "");
}
/* this player's record, before the lobby sends it; a change has the game send it again (it compares
 * the car it last sent, +0x14) */
void cheats_mark(void) {
    uint32_t at = MY_RECORD + MARK; uint8_t a = my_car >= 0 ? MARKED : 0, b = my_car >= 0 ? (uint8_t)my_car : 0;
    if (RD8(at) == a && RD8(at + 1) == b) return;
    WR8(at, a); WR8(at + 1, b); WR8(MY_RECORD + 0x14u, 0xff);
    if (my_car >= 0) rt_log("cheats: my car is GO%02d", my_car);
}
/* the grid is being filled (auto_grid): the players' places have their normal cars by now */
void cheats_grid(int online_race) {
    for (int k = 0; k < 8; k++) base[k] = -1;
    if (!online_race || !cars_on) return;
    if (auto_alone()) {                                                                     /* no lobby, no records: the one player */
        uint32_t at = place(0) + CAR_ID;
        if (my_car >= 0) { base[0] = (int)RD32(at); WR32(at, (uint32_t)go_id(my_car)); rt_log("cheats: driving GO%02d", my_car); }
        return;
    }
    for (uint32_t i = 0; i < 8; i++) {
        int k = (int16_t)RD16(0x7a227au + 2u * i); uint32_t r = RECORDS + RECORD * i;       /* whose place is the record's? */
        if (k < 0 || k >= (int16_t)RD16(0x7a2276u) || RD8(r + MARK) != MARKED || RD8(r + MARK + 1u) > 20) continue;
        int n = RD8(r + MARK + 1u); uint32_t at = place((uint32_t)k) + CAR_ID;
        base[k] = (int)RD32(at); WR32(at, (uint32_t)go_id(n));
        rt_log("cheats: player %d drives GO%02d", k, n);
    }
}
/* the cheat car a player has in this race, or -1 */
int cheat_car(int k) {
    if (k < 0 || k > 7 || base[k] < 0) return -1;
    int id = (int)RD32(place((uint32_t)k) + CAR_ID);
    return id >= 0x32 && id <= 0x42 ? id - 0x32 : id >= 0x1f4 && id <= 0x1f7 ? id - 0x1e3 : -1;
}
void cheats_fast(void) { if (fast && ONLINE()) { WR8(CHEATS, RD8(CHEATS) | 1u); fast_at = now_s(); } }
/* the race is over (no car has moved for 2 s): the code goes off again, or it would stay on for a
 * race alone after this one. A race that was only paused puts it back in with its first step */
void cheats_frame(void) { if (fast_at && now_s() - fast_at > 2.0) { WR8(CHEATS, RD8(CHEATS) & ~1u); fast_at = 0; } }

/* a car's body gets its size (0x42bcb0, eax the car): a cheat car's is its model's, as with GO<nn>
 * (0x42bd03); the place on the grid has the normal car's */
int cheat_car_size(CPU *c) {
    uint32_t car = c->r[EAX], at = RD32(car + 0x220u), model = RD32(car + 0x8a4u);
    if (at < SLOTS || at >= SLOTS + 8 * SLOT || (at - SLOTS) % SLOT || cheat_car((int)((at - SLOTS) / SLOT)) < 0 || model < 0x400000u || model >= GUEST_SIZE - 0x1000u) return 0;
    memmove(G + at + SIZE, G + model + 0x28u, 12);
    return 0;
}
/* the game's function run as if this player had typed GO<nn>, with their normal car in place */
static int as_typed(CPU *c, uint32_t fn) {
    static int in; uint32_t me = RD32(0x6fd4f4u); int n = me < 8 ? cheat_car((int)me) : -1;
    if (in || n < 0 || !ONLINE()) return 0;
    uint32_t at = place(me) + CAR_ID, id = RD32(at), bits = RD32(CHEATS), go = RD32(GO_CAR);
    WR32(at, (uint32_t)base[me]); WR32(CHEATS, bits | 2u); WR32(GO_CAR, (uint32_t)n);
    in = 1; PUSH32(RET_SENTINEL); call_indirect(c, fn); in = 0;
    WR32(at, id); WR32(CHEATS, bits); WR32(GO_CAR, go);
    return 1;
}
int cheat_car_sound(CPU *c) { return as_typed(c, 0x413bc0u); }       /* the engine's sounds */
int cheat_car_dash(CPU *c) { return as_typed(c, 0x494fa0u); }        /* the dashboard */
