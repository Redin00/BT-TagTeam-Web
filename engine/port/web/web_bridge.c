#include "web_bridge.h"
#include "web_vfs.h"
#include "web_net.h"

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
static int sStartMode = 0; /* 0=solo/boot, 1=host, 2=join */
static char sStartCode[16] = "";
static char sPlayerName[32] = "WebWarrior";
static int sBootTriggered = 0;

/* External engine functions */
extern void Port_SettingSave(const char *name, int value);
extern void Port_SettingTextSave(const char *name, const char *value);
extern void Port_SettingsWrite(void);
extern void Port_AudioRefresh(void);
extern SDL_AudioDeviceID Port_AudioDevice(void);
extern void Ui_Toggle(void);

extern void TagNet_Enable(int enabled);
extern void TagNet_Party(int enabled);
extern void TagNet_Start(int role, const char *address, int port);
extern void TagNet_Leave(void);
extern int TagNet_Active(void);
extern int TagNet_InMatch(void);
extern void TagNet_Status(void *out); /* TagNetStatus * */
extern void TagLink_Status(char *out, int size, char *code, int codeSize);
extern int TagLink_Active(void);
extern int TagLink_RttMs(int slot);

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
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_Start(int mode, const char *roomCode) {
    sStartMode = mode;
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
    TagNet_Start(watch ? 10 : 1, code, 0);
}

EMSCRIPTEN_KEEPALIVE
void WebBT3_LeaveRoom(void) {
    TagNet_Leave();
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

static char sTelemetryJson[1024];

EMSCRIPTEN_KEEPALIVE
const char *WebBT3_GetTelemetryJson(void) {
    extern unsigned gGsFrame;
    extern unsigned gPortVBlanks;
    char statusLine[160] = "";
    char roomCode[16] = "";
    int pingMs = -1;

    if (TagLink_Active()) {
        TagLink_Status(statusLine, sizeof(statusLine), roomCode, sizeof(roomCode));
        pingMs = TagLink_RttMs(0);
    }

    snprintf(sTelemetryJson, sizeof(sTelemetryJson),
             "{\"started\":%d,\"frames\":%u,\"vblanks\":%u,\"netActive\":%d,\"inMatch\":%d,"
             "\"roomCode\":\"%s\",\"status\":\"%s\",\"pingMs\":%d}",
             __atomic_load_n(&sStartFlag, __ATOMIC_ACQUIRE),
             gGsFrame,
             gPortVBlanks,
             TagNet_Active(),
             TagNet_InMatch(),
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
        if (sStartMode == 1) {
            WebBT3_HostRoom(sPlayerName);
        } else if (sStartMode == 2 && sStartCode[0] != '\0') {
            WebBT3_JoinRoom(sStartCode, sPlayerName, 0);
        }
    }
}

void WebBT3_TickTelemetry(unsigned frameCount) {
    static Uint64 lastTickMs = 0;
    static unsigned lastFrames = 0;
    Uint64 now = SDL_GetTicks();
    if (lastTickMs == 0) {
        lastTickMs = now;
        lastFrames = frameCount;
        return;
    }
    if (now - lastTickMs < 500) {
        return;
    }
    float fps = (float)(frameCount - lastFrames) * 1000.0f / (float)(now - lastTickMs);
    lastTickMs = now;
    lastFrames = frameCount;

    char statusLine[160] = "";
    char roomCode[16] = "";
    int pingMs = -1;
    if (TagLink_Active()) {
        TagLink_Status(statusLine, sizeof(statusLine), roomCode, sizeof(roomCode));
        pingMs = TagLink_RttMs(0);
    }
    (void)fps;
#ifdef __EMSCRIPTEN__
    static char json[512];
    extern unsigned gPortVBlanks;
    snprintf(json, sizeof(json),
             "{\"fps\":%.1f,\"frames\":%u,\"vblanks\":%u,\"netActive\":%d,\"inMatch\":%d,"
             "\"roomCode\":\"%s\",\"status\":\"%s\",\"pingMs\":%d}",
             fps, frameCount, gPortVBlanks, TagNet_Active(), TagNet_InMatch(),
             roomCode, statusLine, pingMs);
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnTelemetry === 'function') {
            Module.__bt3OnTelemetry(UTF8ToString($0));
        }
    }, json);
#endif
}
