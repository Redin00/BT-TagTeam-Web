#include "web_bridge.h"
#include "web_vfs.h"
#include "web_net.h"
#include "gs/ui.h"

#include <SDL3/SDL.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <emscripten/threading.h>
#else
#define EMSCRIPTEN_KEEPALIVE
#endif

int gWebTouchEnabled = 0;
float gWebMasterVolume = 1.0f;
float gWebBgmVolume = 1.0f;
float gWebSfxVolume = 1.0f;

static int32_t sStartFlag = 0;
static int sStartMode = 0; /* 0=solo/boot, 1=host, 2=join, 3=watch */
static int sStartClassic = 0;
static int sClassicType = 1; /* 0=single, 1=team, 2=dp */
static int sClassicDp = 0;
static int sClassicTime = 3; /* 240s */
static int sAutoOnline = 0;
static char sStartCode[16] = "";
static char sPlayerName[32] = "WebWarrior";
static int sBootTriggered = 0;
static int sGfxPending = 0;
static int sGfxScale4 = 8;
static int sGfxTagLite = 0;
static int sGfxTagFlat = 0;
static int sGfxFrameSkip = 1;
static int sGfxFxOff = 0;
static int sGfxInterp = 0;
static int sGfxSmooth2d = 1;
static int sGfxGlow = 25;
static int sGfxGlare = 15;
static int sGfxSharpBlur = 1;
static int sGfxHudLayout = 0;
static int sGfxWide = 1;

/* External engine functions */
extern void Port_SettingSave(const char *name, int value);
extern void Port_SettingTextSave(const char *name, const char *value);
extern void Port_SettingsWrite(void);
extern void Port_AudioRefresh(void);
extern SDL_AudioDeviceID Port_AudioDevice(void);
extern void Ui_Toggle(void);

extern void TagNet_Enable(int enabled);
extern int TagNet_Enabled(void);
extern void TagNet_Party(int enabled);
extern void TagNet_Start(int role, const char *address, int port);
extern void TagNet_Leave(void);
extern int TagNet_Active(void);
extern int TagNet_InMatch(void);
extern void TagNet_Status(void *out); /* TagNetStatus * */
extern void TagLink_Status(char *out, int size, char *code, int codeSize);
extern int TagLink_Active(void);
extern int TagLink_RttMs(int slot);
extern int Port_WebClassicStart(int role, const char *code, const char *name, int battleType, int dp, int timeLimit);
extern void Port_ClassicLeaveWeb(void);
extern void Port_ClassicTelemetry(int *active, int *inMatch, int *pingMs, char *roomCode, int codeSize, char *status, int statusSize);

extern void WebInput_Set(int slot, unsigned buttons, int lx, int ly, int rx, int ry);

EMSCRIPTEN_KEEPALIVE
uintptr_t WebBT3_GetVfsChannelPtr(void) {
    return WebVfs_GetChannelAddr();
}

EMSCRIPTEN_KEEPALIVE
uintptr_t WebBT3_GetHttpChannelPtr(void) {
    return WebNet_GetHttpChannelAddr();
}

EMSCRIPTEN_KEEPALIVE
uintptr_t WebBT3_GetRelayChannelPtr(void) {
    return WebNet_GetRelayChannelAddr();
}

#define WEB_FRAME_SLOT_BYTES (1920u * 1080u * 4u)
static uint32_t sFrameMailbox[8] __attribute__((aligned(64)));

EMSCRIPTEN_KEEPALIVE
uintptr_t WebBT3_GetFrameMailboxPtr(void) {
    if (sFrameMailbox[4] == 0) {
        void *p0 = calloc(1, WEB_FRAME_SLOT_BYTES);
        void *p1 = calloc(1, WEB_FRAME_SLOT_BYTES);
        if (p0 == NULL || p1 == NULL) {
            free(p0);
            free(p1);
            return 0;
        }
        sFrameMailbox[0] = 0;
        sFrameMailbox[1] = 0;
        sFrameMailbox[2] = 0;
        sFrameMailbox[3] = 0;
        sFrameMailbox[4] = (uint32_t)(uintptr_t)p0;
        sFrameMailbox[5] = (uint32_t)(uintptr_t)p1;
        sFrameMailbox[6] = WEB_FRAME_SLOT_BYTES;
    }
    return (uintptr_t)sFrameMailbox;
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_SetCanvasId(const char *selector) {
    if (selector != NULL && selector[0] != '\0') {
        SDL_SetHint(SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR, selector);
    }
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_Configure(const char *netServiceUrl, const char *playerName, int touchOverlay) {
    if (netServiceUrl != NULL && netServiceUrl[0] != '\0') {
        WebNet_SetServiceUrl(netServiceUrl);
        setenv("BT3_MATCH_URL", netServiceUrl, 1);
    }
    if (playerName != NULL && playerName[0] != '\0') {
        snprintf(sPlayerName, sizeof(sPlayerName), "%s", playerName);
        Port_SettingTextSave("net_name", sPlayerName);
    }
    gWebTouchEnabled = touchOverlay != 0;
    WebVfs_SetEnabled(1);
    setenv("BT3_DATA", "gamedata", 1);
    setenv("BT3_SAVES", "/saves", 1);
    setenv("BT3_SETTINGS", "/saves/bt3_settings.txt", 1);
    setenv("BT3_EXE", "/bt3.wasm", 1);
    setenv("BT3_GS", "gpu", 1);
    setenv("BT3_GPU_API", "gl", 1);
    setenv("BT3_TAG_TEAM", "1", 1);
    setenv("BT3_WIDE", "1", 1);
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_Start(int mode, const char *roomCode) {
    sStartClassic = 0;
    sStartMode = mode;
    sAutoOnline = (mode >= 1 && mode <= 3) ? 1 : 0;
    if (roomCode != NULL) {
        snprintf(sStartCode, sizeof(sStartCode), "%s", roomCode);
    } else {
        sStartCode[0] = '\0';
    }
    __atomic_store_n(&sStartFlag, 1, __ATOMIC_RELEASE);
#ifdef __EMSCRIPTEN__
    emscripten_futex_wake((void *)&sStartFlag, 1);
#endif
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_StartClassic(int mode, const char *roomCode, int battleType, int dp, int timeLimit) {
    sStartClassic = 1;
    sStartMode = mode;
    sClassicType = (battleType >= 0 && battleType <= 2) ? battleType : 1;
    sClassicDp = (dp >= 0 && dp <= 2) ? dp : 0;
    sClassicTime = (timeLimit >= 0 && timeLimit <= 4) ? timeLimit : 3;
    sAutoOnline = 0;
    if (roomCode != NULL) {
        snprintf(sStartCode, sizeof(sStartCode), "%s", roomCode);
    } else {
        sStartCode[0] = '\0';
    }
    __atomic_store_n(&sStartFlag, 1, __ATOMIC_RELEASE);
#ifdef __EMSCRIPTEN__
    emscripten_futex_wake((void *)&sStartFlag, 1);
#endif
}

int WebBT3_IsOnlineBoot(void) {
    return (sStartMode >= 1 && sStartMode <= 3) ? 1 : 0;
}

int WebBT3_TakeAutoOnline(void) {
    if (!sAutoOnline || sStartClassic) {
        return 0;
    }
    sAutoOnline = 0;
    return 1;
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_HostRoom(const char *playerName) {
    if (playerName != NULL && playerName[0] != '\0') {
        snprintf(sPlayerName, sizeof(sPlayerName), "%s", playerName);
        Port_SettingTextSave("net_name", sPlayerName);
        Port_SettingsWrite();
    }
    TagNet_Enable(1);
    TagNet_Party(1);
    TagNet_Start(0, "", 0);
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_JoinRoom(const char *code, const char *playerName, int watch) {
    if (code == NULL || code[0] == '\0') {
        return;
    }
    if (playerName != NULL && playerName[0] != '\0') {
        snprintf(sPlayerName, sizeof(sPlayerName), "%s", playerName);
        Port_SettingTextSave("net_name", sPlayerName);
        Port_SettingsWrite();
    }
    TagNet_Enable(1);
    TagNet_Party(1);
    TagNet_Start(watch ? 2 : 1, code, 0);
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_LeaveRoom(void) {
    if (TagNet_Enabled()) {
        TagNet_Leave();
    } else {
        Port_ClassicLeaveWeb();
    }
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_SetInputState(int slot, unsigned buttons, int lx, int ly, int rx, int ry) {
    WebInput_Set(slot, buttons, lx, ly, rx, ry);
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_SetVolume(float master, float bgm, float sfx) {
    if (master < 0.0f) master = 0.0f;
    if (master > 1.0f) master = 1.0f;
    if (bgm < 0.0f) bgm = 0.0f;
    if (bgm > 1.0f) bgm = 1.0f;
    if (sfx < 0.0f) sfx = 0.0f;
    if (sfx > 1.0f) sfx = 1.0f;
    gWebMasterVolume = master;
    gWebBgmVolume = bgm;
    gWebSfxVolume = sfx;

    Port_SettingSave("music", (int)(bgm * master * 100.0f + 0.5f));
    Port_SettingSave("effects", (int)(sfx * master * 100.0f + 0.5f));
    Port_SettingSave("voices", (int)(sfx * master * 100.0f + 0.5f));
    Port_AudioRefresh();
    SDL_AudioDeviceID dev = Port_AudioDevice();
    if (dev != 0) {
        SDL_SetAudioDeviceGain(dev, master);
    }
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_ToggleOverlay(void) {
    Ui_Toggle();
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_SetGraphics(int scale4, int tagLite, int frameSkip, int fxOff,
                        int smoothMotion, int smooth2d, int glow, int glare,
                        int sharpBlur, int hudLayout, int tagFlat, int wide) {
    if (scale4 < 4) scale4 = 4;
    if (scale4 > 16) scale4 = 16;
    if (smoothMotion < 0) smoothMotion = 0;
    if (smoothMotion > 1) smoothMotion = 1;
    if (glow < 0) glow = 0;
    if (glow > 200) glow = 200;
    if (glare < 0) glare = 0;
    if (glare > 200) glare = 200;
    if (hudLayout < 0) hudLayout = 0;
    if (hudLayout > 2) hudLayout = 2;
    sGfxScale4 = scale4;
    sGfxTagLite = tagLite != 0;
    sGfxFrameSkip = frameSkip != 0;
    sGfxFxOff = fxOff & 0xFF;
    sGfxInterp = smoothMotion;
    sGfxSmooth2d = smooth2d != 0;
    sGfxGlow = glow;
    sGfxGlare = glare;
    sGfxSharpBlur = sharpBlur != 0;
    sGfxHudLayout = hudLayout;
    sGfxTagFlat = tagFlat != 0;
    sGfxWide = wide != 0;
    __atomic_store_n(&sGfxPending, 1, __ATOMIC_RELEASE);
}

void WebBT3_ApplyPendingGraphics(void) {
    if (!__atomic_exchange_n(&sGfxPending, 0, __ATOMIC_ACQ_REL)) {
        return;
    }
    PortVideo v;
    GsGpu_GetSettings(&v);
    v.scale4 = sGfxScale4;
    v.tagLite = sGfxTagLite;
    v.frameSkip = sGfxFrameSkip;
    v.fxOff = sGfxFxOff;
    v.smooth2d = sGfxSmooth2d;
    v.glow = sGfxGlow;
    v.glare = sGfxGlare;
    v.sharpBlur = sGfxSharpBlur;
    v.hudLayout = sGfxHudLayout;
    v.aspectMilli = sGfxWide ? 1778 : 1333;
    GsGpu_SetSettings(&v);
    {
        extern int gsInterp;
        extern void GsDraw_TagFlatSet(int on);
        GsDraw_TagFlatSet(sGfxTagFlat);
        Port_SettingSave("interp", sGfxInterp);
        if (gsInterp >= 0) {
            gsInterp = sGfxInterp;
        }
        Port_SettingsWrite();
    }
}

static char sTelemetryJson[1024];
static unsigned sPresentedFrames = 0;

EMSCRIPTEN_KEEPALIVE
const char *WebBT3_GetTelemetryJson(void) {
    extern unsigned gGsFrame;
    extern unsigned gPortVBlanks;
    extern int gsScale4;
    extern int gsInterp;
    extern uint32_t gsDrawCount;
    extern int gsTexCount;
    extern unsigned gsFxOff;
    extern int Port_TagLite(void);
    extern int GsDraw_TagFlat(void);
    extern int GsDraw_FrameSkip(void);
    char statusLine[160] = "";
    char roomCode[16] = "";
    int pingMs = -1;
    int netActive = 0;
    int inMatch = 0;

    if (TagLink_Active() || TagNet_Enabled()) {
        if (TagLink_Active()) {
            TagLink_Status(statusLine, sizeof(statusLine), roomCode, sizeof(roomCode));
            pingMs = TagLink_RttMs(0);
        }
        netActive = (TagNet_Active() || TagLink_Active()) ? 1 : 0;
        inMatch = TagNet_InMatch();
    } else {
        Port_ClassicTelemetry(&netActive, &inMatch, &pingMs, roomCode, sizeof(roomCode), statusLine, sizeof(statusLine));
    }

    snprintf(sTelemetryJson, sizeof(sTelemetryJson),
             "{\"started\":%d,\"frames\":%u,\"vblanks\":%u,\"scale4\":%d,\"draws\":%u,\"textures\":%d,"
             "\"tagLite\":%d,\"tagFlat\":%d,\"frameSkip\":%d,\"fxOff\":%u,\"smoothMotion\":%d,\"netActive\":%d,\"inMatch\":%d,"
             "\"roomCode\":\"%s\",\"status\":\"%s\",\"pingMs\":%d}",
             __atomic_load_n(&sStartFlag, __ATOMIC_ACQUIRE),
             sPresentedFrames ? sPresentedFrames : gGsFrame,
             gPortVBlanks,
             gsScale4,
             gsDrawCount,
             gsTexCount,
             Port_TagLite() ? 1 : 0,
             GsDraw_TagFlat() ? 1 : 0,
             GsDraw_FrameSkip() ? 1 : 0,
             gsFxOff,
             gsInterp > 0 ? 1 : 0,
             netActive,
             inMatch,
             roomCode,
             statusLine,
             pingMs);
    return sTelemetryJson;
}

void WebBT3_NotifyReady(void) {
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnReady === 'function') {
            Module.__bt3OnReady();
        }
    });
#endif
}

void WebBT3_NotifyError(const char *msg) {
    static char sAsyncError[256];
    if (msg == NULL) msg = "Unknown engine error";
    fprintf(stderr, "bt3: [web error] %s\n", msg);
    snprintf(sAsyncError, sizeof(sAsyncError), "%s", msg);
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnError === 'function') {
            Module.__bt3OnError(UTF8ToString($0));
        }
    }, sAsyncError);
#endif
}

void WebBT3_WaitUntilStarted(void) {
    WebBT3_NotifyReady();
#ifdef __EMSCRIPTEN__
    while (__atomic_load_n(&sStartFlag, __ATOMIC_ACQUIRE) == 0) {
        emscripten_futex_wait((void *)&sStartFlag, 0, -1.0);
    }
#endif
    if (!sBootTriggered) {
        sBootTriggered = 1;
        if (sStartClassic && sStartMode >= 1 && sStartMode <= 3) {
            TagNet_Enable(0);
            Port_WebClassicStart(sStartMode, sStartCode, sPlayerName, sClassicType, sClassicDp, sClassicTime);
        } else if (sStartMode == 1) {
            WebBT3_HostRoom(sPlayerName);
        } else if ((sStartMode == 2 || sStartMode == 3) && sStartCode[0] != '\0') {
            WebBT3_JoinRoom(sStartCode, sPlayerName, sStartMode == 3 ? 1 : 0);
        }
    }
}

void WebBT3_TickTelemetry(unsigned frameCount) {
    extern unsigned gPortLiveBlanks;
    extern unsigned gPortVBlanks;
    extern int gsScale4;
    extern int gsInterp;
    extern uint32_t gsDrawCount;
    extern int gsTexCount;
    extern unsigned gsFxOff;
    extern int Port_TagLite(void);
    extern int GsDraw_TagFlat(void);
    extern int GsDraw_FrameSkip(void);
    static Uint64 lastTickMs = 0;
    static unsigned lastFrames = 0;
    static unsigned lastLiveBlanks = 0;
    sPresentedFrames = frameCount;
    Uint64 now = SDL_GetTicks();
    if (lastTickMs == 0) {
        lastTickMs = now;
        lastFrames = frameCount;
        lastLiveBlanks = gPortLiveBlanks;
        return;
    }
    Uint64 elapsedMs = now - lastTickMs;
    if (elapsedMs < 500) {
        return;
    }
    float fps = (float)(frameCount - lastFrames) * 1000.0f / (float)elapsedMs;
    float speedPct = (float)(gPortLiveBlanks - lastLiveBlanks) * 1000.0f / (float)elapsedMs * (100.0f / 60.0f);
    if (speedPct < 0.0f) speedPct = 0.0f;
    if (speedPct > 200.0f) speedPct = 200.0f;
    lastTickMs = now;
    lastFrames = frameCount;
    lastLiveBlanks = gPortLiveBlanks;

    char statusLine[160] = "";
    char roomCode[16] = "";
    int pingMs = -1;
    int netActive = 0;
    int inMatch = 0;
    if (TagLink_Active() || TagNet_Enabled()) {
        if (TagLink_Active()) {
            TagLink_Status(statusLine, sizeof(statusLine), roomCode, sizeof(roomCode));
            pingMs = TagLink_RttMs(0);
        }
        netActive = (TagNet_Active() || TagLink_Active()) ? 1 : 0;
        inMatch = TagNet_InMatch();
    } else {
        Port_ClassicTelemetry(&netActive, &inMatch, &pingMs, roomCode, sizeof(roomCode), statusLine, sizeof(statusLine));
    }
#ifdef __EMSCRIPTEN__
    static char json[768];
    snprintf(json, sizeof(json),
             "{\"fps\":%.1f,\"speedPct\":%.0f,\"frames\":%u,\"vblanks\":%u,\"scale4\":%d,\"draws\":%u,\"textures\":%d,"
             "\"tagLite\":%d,\"tagFlat\":%d,\"frameSkip\":%d,\"fxOff\":%u,\"smoothMotion\":%d,\"netActive\":%d,\"inMatch\":%d,"
             "\"roomCode\":\"%s\",\"status\":\"%s\",\"pingMs\":%d}",
             fps, speedPct, frameCount, gPortVBlanks, gsScale4, gsDrawCount, gsTexCount,
             Port_TagLite() ? 1 : 0, GsDraw_TagFlat() ? 1 : 0, GsDraw_FrameSkip() ? 1 : 0, gsFxOff, gsInterp > 0 ? 1 : 0,
             netActive, inMatch,
             roomCode, statusLine, pingMs);
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnTelemetry === 'function') {
            Module.__bt3OnTelemetry(UTF8ToString($0));
        }
    }, json);
#endif
}
