/* Native headless GPU rendering for tests: with RT_HEADLESS=1 RT_DUMP=N the
 * Glide frames are rendered offscreen (EGL, surfaceless Mesa) on the game
 * thread and every Nth one is written to build/frames/gNNNNN.ppm. */
#if !defined(__EMSCRIPTEN__) && !defined(RT_NO_SDL)
#define _GNU_SOURCE
#include <time.h>
#include "rt.h"
#include "gpu.h"
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl3.h>

extern GLuint gpu_target_fbo;
extern volatile double gpu_renderer_seen_reset;
void gpu_headless_frame(GFrame *unused) {
    (void)unused;
    static int every = -1, n;
    if (every < 0) {
        every = 0;
        if (getenv("RT_HEADLESS") && getenv("RT_DUMP")) every = atoi(getenv("RT_DUMP"));
        if (every <= 0) every = 0;
    }
    static int from = -1, W = 640, H = 480;      /* RT_DUMP_FROM=ms: none before; RT_DUMP_SIZE=1920x1080 */
    if (from < 0) {
        const char *e = getenv("RT_DUMP_FROM"); from = e ? atoi(e) : 0;
        e = getenv("RT_DUMP_SIZE"); if (e && (sscanf(e, "%dx%d", &W, &H) != 2 || W < 64 || H < 48 || W > 7680 || H > 4320)) { W = 640; H = 480; }
    }
    if (!every || ++n % every) return;
    { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); static double t0; double now = (double)t.tv_sec + t.tv_nsec * 1e-9; if (!t0) t0 = now; if ((now - t0) * 1000 < from) return; }
    static EGLDisplay dpy; static int ok = -1; static GLuint fb, rb;
    if (ok < 0) {
        ok = 0;
        PFNEGLGETPLATFORMDISPLAYEXTPROC gpd = (PFNEGLGETPLATFORMDISPLAYEXTPROC)eglGetProcAddress("eglGetPlatformDisplayEXT");
        dpy = gpd ? gpd(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, NULL) : eglGetDisplay(EGL_DEFAULT_DISPLAY);
        if (!dpy || !eglInitialize(dpy, NULL, NULL)) { rt_log("gpu headless: no EGL display"); return; }
        eglBindAPI(EGL_OPENGL_ES_API);
        rt_log("gpu headless: EGL %s (%s)", eglQueryString(dpy, EGL_VENDOR), eglQueryString(dpy, EGL_VERSION));
        EGLint ca[] = { EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT, EGL_SURFACE_TYPE, 0, EGL_NONE }; EGLConfig cfg = NULL; EGLint nc = 0;
        if (!eglChooseConfig(dpy, ca, &cfg, 1, &nc) || !nc) cfg = NULL;   /* EGL_KHR_no_config_context */
        EGLint xa[] = { EGL_CONTEXT_MAJOR_VERSION, 3, EGL_NONE };
        EGLContext ctx = eglCreateContext(dpy, cfg, EGL_NO_CONTEXT, xa);
        if (!ctx || !eglMakeCurrent(dpy, EGL_NO_SURFACE, EGL_NO_SURFACE, ctx)) { rt_log("gpu headless: no EGL context"); return; }
        glGenFramebuffers(1, &fb); glGenRenderbuffers(1, &rb);
        glBindRenderbuffer(GL_RENDERBUFFER, rb); glRenderbufferStorage(GL_RENDERBUFFER, GL_RGBA8, W, H);
        glBindFramebuffer(GL_FRAMEBUFFER, fb); glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER, rb);
        ok = 1;
    }
    if (!ok) return;
    gpu_target_fbo = fb;
    gpu_render(W, H);
    gpu_renderer_seen_reset = 1;
    static uint8_t *px; if (!px) px = malloc((size_t)W * (size_t)H * 4);
    glBindFramebuffer(GL_FRAMEBUFFER, fb);
    glReadPixels(0, 0, W, H, GL_RGBA, GL_UNSIGNED_BYTE, px);
    const char *dir = getenv("RT_DUMP_DIR") ? getenv("RT_DUMP_DIR") : "build/frames";
    char path[512]; snprintf(path, sizeof path, "%s/g%06d.ppm", dir, n);
    FILE *f = fopen(path, "wb"); if (!f) return;
    fprintf(f, "P6\n%d %d\n255\n", W, H);
    for (int y = H - 1; y >= 0; y--) for (int x = 0; x < W; x++) fwrite(px + ((size_t)y * (size_t)W + (size_t)x) * 4, 1, 3, f);
    fclose(f);
}
#endif
