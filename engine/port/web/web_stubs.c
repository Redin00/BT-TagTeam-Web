#include <SDL3/SDL.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../src/gs/gs_draw.h"
#include "../src/gs/gs_internal.h"
#include "../src/gs/net_update.h"
#include "../src/gs/ui.h"

/* ---- Helpers shared from excluded gs_gpu.c ---- */
extern void GsGl_Vsync(int on);
extern int GsGl_PauseFrame(void);
extern int Port_Setting(const char *name, int def);
extern void Port_SettingSave(const char *name, int value);
extern void Port_SettingsWrite(void);
extern int PortInput_ComboPoll(void);
extern int PortInput_Hotkey(const SDL_Event *ev);
extern void PortA11y_Event(const SDL_Event *ev);
extern int GsDraw_FullscreenEvent(const SDL_Event *ev);
extern int Ui_Event(const SDL_Event *ev);
extern int Ui_QuitAsk(void);
extern void Ui_Toggle(void);
extern SDL_Window *GsDraw_WindowHandle(void);

int gPortEscOff = 0;
int gPortTextMode = 0;
static int sEscHit = 0;
static char sText[64];
static int sTextHead = 0, sTextTail = 0;
static volatile int sImeWant = 0;
static int sImeOn = 0;
static float sMouseWinX = 0.0f, sMouseWinY = 0.0f;
static int sMouseButtons = 0, sMouseWheel = 0, sMouseSeen = 0;
static int sAxisKey = 0;
static int sPresentWant = -1;

void Port_EscQuit(int on) {
    gPortEscOff = !on;
    sEscHit = 0;
}

int Port_EscTake(void) {
    int hit = sEscHit;
    sEscHit = 0;
    return hit;
}

void Port_TextMode(int on) {
    gPortTextMode = on;
    sTextHead = sTextTail = 0;
    if (!on) {
        sImeWant = 0;
    }
}

void Port_TextKeyboard(int on) {
    sImeWant = on && gPortTextMode;
}

int Port_TextRead(void) {
    int c;
    if (sTextHead == sTextTail) {
        return 0;
    }
    c = (unsigned char)sText[sTextTail];
    sTextTail = (sTextTail + 1) & 63;
    return c;
}

int Port_AxisKey(void) {
    return sAxisKey;
}

void Port_AxisKeySet(int k) {
    sAxisKey = k;
}

void Port_MouseState(int *out) {
    out[0] = (int)(sMouseWinX * 10000.0f / 1280.0f);
    out[1] = (int)(sMouseWinY * 10000.0f / 720.0f);
    out[2] = sMouseButtons;
    out[3] = sMouseWheel;
    out[4] = sMouseSeen;
    sMouseWheel = 0;
}

int Port_GameEvent(const SDL_Event *evp, int early) {
    SDL_Event ev = *evp;
    if (early) {
        if (ev.type == SDL_EVENT_MOUSE_MOTION) {
            sMouseWinX = ev.motion.x;
            sMouseWinY = ev.motion.y;
            sMouseSeen = 1;
        } else if (ev.type == SDL_EVENT_MOUSE_BUTTON_DOWN || ev.type == SDL_EVENT_MOUSE_BUTTON_UP) {
            int bit = ev.button.button == SDL_BUTTON_LEFT ? 1 : ev.button.button == SDL_BUTTON_RIGHT ? 2 : ev.button.button == SDL_BUTTON_MIDDLE ? 4 : 0;
            sMouseWinX = ev.button.x;
            sMouseWinY = ev.button.y;
            sMouseButtons = ev.type == SDL_EVENT_MOUSE_BUTTON_DOWN ? (sMouseButtons | bit) : (sMouseButtons & ~bit);
            sMouseSeen = 1;
        } else if (ev.type == SDL_EVENT_MOUSE_WHEEL) {
            sMouseWheel += ev.wheel.y > 0.0f ? 1 : ev.wheel.y < 0.0f ? -1 : 0;
        }
        return 0;
    }
    if (gPortTextMode && ev.type == SDL_EVENT_TEXT_INPUT && ev.text.text != NULL) {
        const unsigned char *t = (const unsigned char *)ev.text.text;
        for (; *t != 0; t++) {
            int c = *t;
            if (c >= 32 && c < 127 && ((sTextHead + 1) & 63) != sTextTail) {
                sText[sTextHead] = (char)c;
                sTextHead = (sTextHead + 1) & 63;
            }
        }
        return 1;
    }
    if (gPortTextMode && ev.type == SDL_EVENT_KEY_DOWN) {
        int c = 0;
        SDL_Keycode k = ev.key.key;
        if (k == SDLK_BACKSPACE) c = 8;
        else if (k == SDLK_RETURN || k == SDLK_KP_ENTER) c = ev.key.repeat ? 0 : 13;
        else if (k == SDLK_ESCAPE) c = ev.key.repeat ? 0 : 27;
        else if (k >= 32 && k < 127 && !(ev.key.mod & (SDL_KMOD_CTRL | SDL_KMOD_ALT))) {
            c = (int)k;
        }
        if (c != 0 && ((sTextHead + 1) & 63) != sTextTail) {
            sText[sTextHead] = (char)c;
            sTextHead = (sTextHead + 1) & 63;
        }
        if (k == SDLK_ESCAPE || c != 0) {
            return 1;
        }
    }
    if (ev.type == SDL_EVENT_KEY_DOWN && ev.key.key == SDLK_ESCAPE && gPortEscOff) {
        if (!ev.key.repeat) {
            sEscHit = 1;
        }
        return 1;
    }
    return 0;
}

void GsGpu_Vsync(int on) {
    GsGl_Vsync(on);
}

int GsGpu_PresentGet(void) {
    return sPresentWant >= 0 ? sPresentWant : Port_Setting("present", 1);
}

void GsGpu_PresentSet(int want) {
    if (want < 0 || want > 3) want = 1;
    sPresentWant = want;
    Port_SettingSave("present", want);
    Port_SettingsWrite();
}

int GsGpu_PauseFrame(void) {
    return GsGl_PauseFrame();
}

void GsGpu_PollEvents(void) {
    SDL_Event ev;
    GsGpu_TitlePoll();
    if (PortInput_ComboPoll()) {
        Ui_Toggle();
    }
    while (SDL_PollEvent(&ev)) {
        if (Port_GameEvent(&ev, 1)) continue;
        if (ev.type != SDL_EVENT_MOUSE_BUTTON_DOWN && GsDraw_FullscreenEvent(&ev)) continue;
        PortA11y_Event(&ev);
        if (PortInput_Hotkey(&ev)) {
            Ui_Toggle();
            continue;
        }
        if (Ui_Event(&ev)) continue;
        if (ev.type == SDL_EVENT_MOUSE_BUTTON_DOWN && GsDraw_FullscreenEvent(&ev)) continue;
        if (Port_GameEvent(&ev, 0)) continue;
    }
    (void)sImeOn;
}

/* Stub Vulkan backend (unused on WebGL2) */
static int vk_fail_init(void) { return 0; }
static void vk_noop_void(void) {}
static GsTex vk_noop_tex(int i) { (void)i; return 0; }
static GsTex vk_noop_tex_create(uint32_t w, uint32_t h, int f, int l) { (void)w; (void)h; (void)f; (void)l; return 0; }
static int vk_noop_tex_upload(GsTex t, int l, uint32_t w, uint32_t h, int f, const void *p, uint32_t b) { (void)t; (void)l; (void)w; (void)h; (void)f; (void)p; (void)b; return 0; }
static void vk_noop_tex_destroy(GsTex t) { (void)t; }
static int vk_noop_int_void(void) { return 0; }
static GsTex vk_noop_white(void) { return 0; }
static void vk_noop_scale(void) {}

GsBackend sVulkanBackend = {
    .init = vk_fail_init,
    .whiteTex = vk_noop_white,
    .targetColor = vk_noop_tex,
    .targetAux = vk_noop_tex,
    .targetDepth = vk_noop_tex,
    .texCreate = vk_noop_tex_create,
    .texUpload = vk_noop_tex_upload,
    .texDestroy = vk_noop_tex_destroy,
    .texSlotsLeft = vk_noop_int_void,
    .frameEnd = vk_noop_void,
    .scaleChanged = vk_noop_scale,
};

/* ---- Stubs for excluded desktop/Android-only modules ---- */
void GsAdpf_Frame(uint64_t workNs, uint64_t targetNs) { (void)workNs; (void)targetNs; }

int GsCapture_Key(const SDL_Event *ev) { (void)ev; return 0; }
void GsCapture_Quit(void) {}
int GsCapture_GLWants(void) { return 0; }
void GsCapture_GLGive(const uint8_t *bottomUp, int sw, int sh) { (void)bottomUp; (void)sw; (void)sh; }

int GsAstc_Load(const char *src, void *img) { (void)src; (void)img; return 0; }
void GsAstc_Queue(const char *src) { (void)src; }

void Port_CrashInit(void) {}
void Port_CrashStage(const char *s) { (void)s; }

/* net_update.c & gs_photo.cpp stubs */
const char *Update_Version(void) { return "web-dev"; }
void Update_Cleanup(void) {}
void Update_Check(void) {}
void Update_Status(UpdateStatus *out) {
    if (out != NULL) {
        memset(out, 0, sizeof(*out));
        out->current = "web-dev";
    }
}
const char *Update_Notes(void) { return ""; }
void Update_Download(void) {}
void Update_Install(void) {}
int Update_Relaunch(void) { return 0; }
int Update_BlocksOnline(void) { return 0; }
const char *Update_OnlineNote(void) { return ""; }
int Update_LastResult(const char **version) {
    if (version != NULL) *version = NULL;
    return 0;
}

int GsPhoto_GLWanted(void) { return 0; }
void GsPhoto_GLGive(const uint8_t *bottomUp, int w, int h, int rx, int ry, int rw, int rh) {
    (void)bottomUp; (void)w; (void)h; (void)rx; (void)ry; (void)rw; (void)rh;
}
void GsCapture_PhotoWant(void) {}
int GsCapture_PhotoCrop(int ix0, int iy0, int ix1, int iy1, uint8_t *out, int ow, int oh) {
    (void)ix0; (void)iy0; (void)ix1; (void)iy1; (void)out; (void)ow; (void)oh;
    return 0;
}
int GsCapture_PhotoSize(int *w, int *h) {
    if (w != NULL) *w = 0;
    if (h != NULL) *h = 0;
    return 0;
}
int sceCdSearchFile(void *file, char *name) {
    (void)file; (void)name;
    return 0;
}

void NetUpdate_Start(void) {}
void NetUpdate_Poll(void) {}
int NetUpdate_Busy(void) { return 0; }
const char *NetUpdate_Line(void) { return ""; }
int NetUpdate_Available(void) { return 0; }
const char *NetUpdate_Version(void) { return ""; }
void NetUpdate_Download(void) {}
void NetUpdate_Apply(void) {}
void NetUpdate_Cancel(void) {}
void NetUpdate_Dismiss(void) {}
