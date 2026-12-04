/* Native regression checks for the client that consumes host bundles and car states.
 * clang -O2 -ffunction-sections -fdata-sections tools/net-smoothing-test.c \
 *   -Wl,--gc-sections -lpthread -lm -o /tmp/net-smoothing-test && /tmp/net-smoothing-test
 */
#include "../runtime/net.c"
#include <assert.h>

uint8_t *G;
void rt_log(const char *fmt, ...) { (void)fmt; }

static const uint8_t host[6] = {1};

static void send_bundle(uint8_t seq, uint8_t throttle) {
    uint8_t p[47] = {0x40, 1, 0x40, 2, 0xea, 'd', 'a', 't', 0xfe, 33, seq, 0, 0, 0, 6};
    p[16] = throttle;
    assert(pace_take(host, p, sizeof p));
}

static void test_late_controls(void) {
    /* The game has already advanced across the sequence wrap on predictions.
     * Hold the next deadline in the future while we inspect the receiver. */
    pace_start(126, tnow(), host);
    pq_arrival = tnow();
    pq_t = tnow() + 60;
    pq_rrel = 2;
    pq_last_len = 47;
    pq_last[10] = 126;
    uint8_t virtual_seq = pq_v;
    send_bundle(0, 95);
    send_bundle(127, 40);
    send_bundle(0, 95);
    pthread_mutex_lock(&pq_mu);
    assert(pq_last[10] == 0 && pq_last[16] == 95 && pq_last_real > 0);
    assert(pq_v == virtual_seq && pq_rrel == 2);
    pthread_mutex_unlock(&pq_mu);
}

static void send_position(uint8_t slot, uint32_t timestamp, float x) {
    uint8_t d[15 + CAR_BYTES] = {'S', 'Y', 0, 1};
    memcpy(d + 4, &timestamp, sizeof timestamp);
    memcpy(d + 8, host, sizeof host);
    d[14] = slot;
    memcpy(d + 15, &x, sizeof x);
    sync_state_in(host, d, sizeof d);
}

static void test_snapshots(void) {
    my_slot = 1;
    race_host_known = 1;
    memcpy(race_host, host, sizeof host);
    send_position(2, UINT32_MAX - 2, 1);
    send_position(2, 4, 2);
    remote[2].have = 0;  /* Out-of-order delivery after the new state was consumed. */
    send_position(2, UINT32_MAX, 3);
    send_position(2, 4, 2);
    assert(!remote[2].have && remote[2].sent_ms == 4);
    send_position(1, 5, 3);
    assert(!remote[1].have);
}

static void test_traffic_relocation(void) {
    const uint32_t car = 0x500000u;
    const float old[] = {100, 0, 0}, moved[] = {400, 0, 0};
    RemoteCar r = {0};
    WR8(car + 0x200u, 0x12);
    assert(!waiting_for_traffic(&r, car, old, 0, 1));
    assert(waiting_for_traffic(&r, car, old, 90000, 2));
    assert(!waiting_for_traffic(&r, car, moved, 0, 2.1));
    assert(waiting_for_traffic(&r, car, moved, 90000, 3));
    assert(!waiting_for_traffic(&r, car, moved, 90000, 3.4));
    assert(!waiting_for_traffic(&r, car, old, 90000, 3.5)); /* host moved first */
    WR8(car + 0x200u, 5);
    assert(!waiting_for_traffic(&r, car, old, 90000, 4));   /* human racer */
}

int main(void) {
    G = calloc(1, 8 << 20);
    assert(G);
    online = 1;
    test_snapshots();
    test_traffic_relocation();
    test_late_controls();
    puts("Client-Server smoothing checks passed");
    return 0;
}
