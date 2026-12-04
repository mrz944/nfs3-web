/* Native checks for net_take_controls (runtime/net.c): online, a step takes this player's newest
 * steering and pedals, and every button change once, in order.
 *   cc -O1 -Iruntime -ffunction-sections -fdata-sections tools/own-controls-test.c \
 *     -Wl,--gc-sections -lpthread -lm -o build/own-controls-test && build/own-controls-test
 *   RT_OWN_NEWEST=0 build/own-controls-test     (checks the switch: steps are left as they are)
 */
#include "../runtime/net.c"
#include <assert.h>

uint8_t *G;
void rt_log(const char *fmt, ...) { (void)fmt; }

#define RING 0x7d3714u
#define MARKS 0x7d4714u
#define WRITTEN 0x7d5718u
#define PRESS 0x02u                                   /* a button the game fires on a press */
static uint32_t sample(uint8_t steer, uint8_t gas, uint8_t buttons) { return steer | (uint32_t)gas << 8 | (uint32_t)buttons << 24; }

/* the input thread files sample n (a count: slot n & 127) */
static void file(uint32_t n, uint32_t ctl) {
    WR32(RING + 4u * (n & 0x7fu), ctl); WR32(MARKS + 4u * (n & 0x7fu), 1); WR32(WRITTEN, n + 1u);
}
/* the race loop takes step n: what the game gets for it */
static uint32_t take(uint32_t n) {
    CPU c = {0}; c.r[EAX] = n;
    net_take_controls(&c);
    uint32_t v = RD32(RING + 4u * (n & 0x7fu));
    WR32(MARKS + 4u * (n & 0x7fu), 0);
    return v;
}
static int presses(const uint32_t *got, int n) {    /* button-down edges the game sees */
    int k = 0; uint8_t was = 0;
    for (int i = 0; i < n; i++) { uint8_t b = (uint8_t)(got[i] >> 24); if ((b & PRESS) && !(was & PRESS)) k++; was = b; }
    return k;
}
static void reset(void) { memset(G + RING, 0, 0x2100); own_btn.ok = 0; }

int main(void) {
    G = calloc(1, 0x800000);
    online = 1; sync_on = 1; am_host = 1;
    WR32(0x6fd514u, 2); WR32(0x6fd4f4u, 0);         /* two players, this one is player 0 */

    if (getenv("RT_OWN_NEWEST") && !atoi(getenv("RT_OWN_NEWEST"))) {
        reset(); file(9, 0); file(10, sample(0, 0, 0)); file(11, sample(0, 255, PRESS)); file(12, sample(0, 255, 0));
        assert(take(10) == sample(0, 0, 0) && take(11) == sample(0, 255, PRESS) && take(12) == sample(0, 255, 0));
        puts("RT_OWN_NEWEST=0: steps left as they were"); return 0;
    }

    /* the review's case: release, press, release filed for steps 10-12 before step 10 is taken */
    reset(); file(9, 0); file(10, sample(0, 0, 0)); file(11, sample(0, 0, PRESS)); file(12, sample(0, 0, 0));
    uint32_t got[8];
    for (int i = 0; i < 3; i++) got[i] = take(10 + i);
    assert(presses(got, 3) == 1);
    puts("a tap inside the skipped samples arrives once");

    /* steering and pedals: the newest at once */
    reset(); file(9, 0); file(10, sample(0, 0, 0)); file(11, sample(128, 0, 0)); file(12, sample(200, 255, 0));
    assert((take(10) & 0xffffff) == (sample(200, 255, 0) & 0xffffff));
    puts("steering and pedals are the newest");

    /* across the ring's end: samples 125-130 are slots 125, 126, 127, 0, 1, 2 */
    reset(); file(125, 0); file(126, sample(0, 0, 0)); file(127, sample(0, 0, PRESS)); file(128, sample(0, 0, 0)); file(129, sample(0, 0, 0));
    for (int i = 0; i < 4; i++) got[i] = take(126 + i);
    file(130, sample(0, 0, 0)); got[4] = take(130);
    assert(presses(got, 5) == 1);
    puts("across the ring's end too");

    /* two taps in the skipped samples stay two (two gear shifts) */
    reset(); file(19, 0);
    uint8_t taps[] = {0, PRESS, 0, PRESS, 0, 0};
    for (int i = 0; i < 6; i++) file(20 + (uint32_t)i, sample(0, 0, taps[i]));
    for (int i = 0; i < 6; i++) got[i] = take(20 + (uint32_t)i);
    assert(presses(got, 6) == 2);
    puts("two taps stay two");

    /* a held button: one press, held while it is held, released after */
    reset(); file(29, 0);
    uint8_t held[] = {PRESS, PRESS, PRESS, PRESS, 0, 0};
    for (int i = 0; i < 6; i++) file(30 + (uint32_t)i, sample(0, 0, held[i]));
    for (int i = 0; i < 6; i++) got[i] = take(30 + (uint32_t)i);
    assert(presses(got, 6) == 1 && !(got[5] >> 24));
    puts("a held button fires once and is let go");

    /* one sample at a time (no backlog): as the game had it */
    reset(); file(39, 0);
    uint8_t seq[] = {0, PRESS, 0, PRESS, PRESS, 0};
    for (int i = 0; i < 6; i++) { file(40 + (uint32_t)i, sample((uint8_t)i, 0, seq[i])); got[i] = take(40 + (uint32_t)i); assert(got[i] == sample((uint8_t)i, 0, seq[i])); }
    puts("without a backlog every step is its own sample");

    /* not in an online race with smoother play: left alone */
    reset(); am_host = 0; file(49, 0); file(50, sample(0, 0, 0)); file(51, sample(9, 9, PRESS));
    assert(take(50) == sample(0, 0, 0));
    puts("offline: steps left as they were");
    puts("all passed");
    return 0;
}
