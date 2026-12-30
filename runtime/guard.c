/* A safety net around drawing the game can do without. In the browser a bad memory address ends the
 * game's thread for good: the picture stands still and only a reload helps. It happened as the car
 * screen opened (Player Car in the menu), drawing the glow of the car's headlights. So those parts
 * run where such a fault is caught: that part of the picture is left out, the game goes on, and the
 * log says where it was. Natively nothing is caught. */
#include <stdio.h>
#include <stdlib.h>
#include "cpu.h"
#include "rt.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

EMSCRIPTEN_KEEPALIVE void rt_run_guest(CPU *c, uint32_t fn) { PUSH32(RET_SENTINEL); call_indirect(c, fn); }

EM_JS_DEPS(guard, "$stackSave,$stackRestore,$stringToUTF8");
/* 0: it ran; 1: a fault, and where (the browser's own call stack) */
EM_JS(int, run_caught, (CPU *c, uint32_t fn, char *where, int size), {
    const sp = stackSave();
    try { _rt_run_guest(c, fn); return 0; }
    catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;         /* a thread's own way out, not a fault */
        stackRestore(sp);
        stringToUTF8(String(e.stack || e), where, size);
        return 1;
    }
});
/* a fault anywhere else still ends its thread, but the log then has the place too */
EM_JS(void, rt_log_faults, (void), {
    if (globalThis.rtFaults) return;
    globalThis.rtFaults = 1;
    addEventListener('error', (e) => { if (e.error && e.error.stack) err('fault: ' + e.error.stack); });
});

/* RT_BREAK=glow:3 or car:3 : a test, the first three calls get a bad address; RT_BREAK_BARE=1: not caught */
static int breaks(const char *what) {
    static int left = -1; static char part[8];
    if (left < 0) { const char *e = getenv("RT_BREAK"); left = 0; if (e) sscanf(e, "%7[a-z]:%d", part, &left); }
    return left > 0 && !strcmp(part, what) && left--;
}

typedef struct { const char *name; uint32_t fn; int in, bad; } Net;
/* 1: done here, drawn or left out (*faulted); 0: the game's own function goes on */
static int guarded(CPU *c, Net *n, int *faulted) {
    static int bare = -1; if (bare < 0) bare = getenv("RT_BREAK_BARE") != NULL;
    *faulted = 0;
    if (n->in) return 0;
    if (n->bad >= 5) { *faulted = 1; return 1; }                      /* every time: not any more */
    CPU was = *c;
    if (breaks(n->name)) c->r[EAX] = 0xE0000000u;
    char where[1500]; where[0] = 0; int bad = 0;
    n->in = 1; if (bare) rt_run_guest(c, n->fn); else bad = run_caught(c, n->fn, where, sizeof where); n->in = 0;
    if (!bad) return 1;
    if (++n->bad <= 3) {
        rt_log("guard: the menu car's %s left out, a bad address (%d): %s", n->name, n->bad, where);
        rt_log("guard: before %08x %08x %08x %08x %08x %08x %08x %08x, at the fault %08x %08x %08x %08x %08x %08x %08x %08x",
               was.r[0], was.r[1], was.r[2], was.r[3], was.r[4], was.r[5], was.r[6], was.r[7],
               c->r[0], c->r[1], c->r[2], c->r[3], c->r[4], c->r[5], c->r[6], c->r[7]);
        if (c->r[ESP] >= 0x10000u && c->r[ESP] < GUEST_SIZE - 0x3000u) guest_backtrace(c);
    }
    *c = was; *faulted = 1;
    return 1;
}
#else
void rt_log_faults(void) {}
typedef struct { const char *name; uint32_t fn; int in, bad; } Net;
static int guarded(CPU *c, Net *n, int *faulted) { (void)c; (void)n; *faulted = 0; return 0; }
#endif

/* 0x466740: eax the car's model; the glows drawn go as a list (first, last) to esi, which is the result */
int menu_car_glow(CPU *c) {
    static Net n = {"glow", 0x466740u};
    int bad, done = guarded(c, &n, &bad);
    if (bad) { WR32(c->r[ESI], 0); WR32(c->r[ESI] + 4u, 0); c->r[EAX] = c->r[ESI]; }
    return done;
}
/* 0x466cf0: the car itself, one of the screen's items; its result 0 is "nothing chosen" */
int menu_car(CPU *c) {
    static Net n = {"car", 0x466cf0u};
    int bad, done = guarded(c, &n, &bad);
    if (bad) c->r[EAX] = 0;
    return done;
}
