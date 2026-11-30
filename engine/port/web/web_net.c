#include "web_net.h"

#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <emscripten/threading.h>
#endif

static WebNetHttpChannel sHttpChan __attribute__((aligned(64)));
static WebNetRelayChannel sRelayChan __attribute__((aligned(64))) = {
    .state = 0,
    .tx = { .writePos = 0, .readPos = 0, .cap = WEB_NET_RING_CAP, .dropped = 0 },
    .rx = { .writePos = 0, .readPos = 0, .cap = WEB_NET_RING_CAP, .dropped = 0 },
};

static pthread_mutex_t sHttpLock = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t sTxLock = PTHREAD_MUTEX_INITIALIZER;
static char sServiceUrl[256] = "";

uintptr_t WebNet_GetHttpChannelAddr(void) {
    return (uintptr_t)&sHttpChan;
}

uintptr_t WebNet_GetRelayChannelAddr(void) {
    return (uintptr_t)&sRelayChan;
}

void WebNet_SetServiceUrl(const char *url) {
    if (url != NULL) {
        snprintf(sServiceUrl, sizeof(sServiceUrl), "%s", url);
    } else {
        sServiceUrl[0] = '\0';
    }
}

const char *WebNet_GetServiceUrl(void) {
    return sServiceUrl;
}

int WebNet_HttpPost(const char *url, const char *json, char *out, int outSize) {
    if (url == NULL || out == NULL || outSize <= 0) {
        return 0;
    }
    out[0] = '\0';

    pthread_mutex_lock(&sHttpLock);
    snprintf(sHttpChan.url, sizeof(sHttpChan.url), "%s", url);
    snprintf(sHttpChan.body, sizeof(sHttpChan.body), "%s", json != NULL ? json : "");
    sHttpChan.ok = 0;
    sHttpChan.statusCode = 0;
    sHttpChan.respLen = 0;
    sHttpChan.resp[0] = '\0';
    __atomic_store_n(&sHttpChan.state, 1, __ATOMIC_RELEASE);

#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnHttpRequest === 'function') {
            Module.__bt3OnHttpRequest($0);
        }
    }, (int32_t)(uintptr_t)&sHttpChan);

    while (__atomic_load_n(&sHttpChan.state, __ATOMIC_ACQUIRE) == 1) {
        emscripten_futex_wait((void *)&sHttpChan.state, 1, -1.0);
    }
#else
    __atomic_store_n(&sHttpChan.state, 2, __ATOMIC_RELEASE);
#endif

    int ok = sHttpChan.ok;
    int len = sHttpChan.respLen;
    if (len > 0) {
        if (len >= outSize) {
            len = outSize - 1;
        }
        memcpy(out, sHttpChan.resp, (size_t)len);
        out[len] = '\0';
    }
    __atomic_store_n(&sHttpChan.state, 0, __ATOMIC_RELEASE);
    pthread_mutex_unlock(&sHttpLock);
    return ok;
}

static uint32_t align4(uint32_t n) {
    return (n + 3u) & ~3u;
}

int WebNet_RelayOpen(const char *wsUrl, int isHost, int myId) {
    if (wsUrl == NULL || wsUrl[0] == '\0') {
        return 0;
    }
    __atomic_store_n(&sRelayChan.tx.writePos, 0, __ATOMIC_RELEASE);
    __atomic_store_n(&sRelayChan.tx.readPos, 0, __ATOMIC_RELEASE);
    __atomic_store_n(&sRelayChan.rx.writePos, 0, __ATOMIC_RELEASE);
    __atomic_store_n(&sRelayChan.rx.readPos, 0, __ATOMIC_RELEASE);
    sRelayChan.tx.cap = WEB_NET_RING_CAP;
    sRelayChan.rx.cap = WEB_NET_RING_CAP;
    sRelayChan.isHost = isHost ? 1 : 0;
    sRelayChan.myId = myId;
    snprintf(sRelayChan.wsUrl, sizeof(sRelayChan.wsUrl), "%s", wsUrl);
    __atomic_store_n(&sRelayChan.state, 1, __ATOMIC_RELEASE);
    __atomic_store_n(&sRelayChan.cmdState, 1, __ATOMIC_RELEASE);

#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnRelayOpen === 'function') {
            Module.__bt3OnRelayOpen($0);
        }
    }, (int32_t)(uintptr_t)&sRelayChan);

    while (__atomic_load_n(&sRelayChan.cmdState, __ATOMIC_ACQUIRE) == 1) {
        emscripten_futex_wait((void *)&sRelayChan.cmdState, 1, -1.0);
    }
#else
    __atomic_store_n(&sRelayChan.state, -1, __ATOMIC_RELEASE);
    __atomic_store_n(&sRelayChan.cmdState, 0, __ATOMIC_RELEASE);
#endif

    return __atomic_load_n(&sRelayChan.state, __ATOMIC_ACQUIRE) == 2 ? 1 : 0;
}

void WebNet_RelaySend(const uint8_t *data, int len) {
    if (data == NULL || len <= 0 || len > 4096) {
        return;
    }
    if (__atomic_load_n(&sRelayChan.state, __ATOMIC_ACQUIRE) != 2) {
        return;
    }

    pthread_mutex_lock(&sTxLock);
    uint32_t cap = sRelayChan.tx.cap;
    uint32_t wp = __atomic_load_n(&sRelayChan.tx.writePos, __ATOMIC_RELAXED);
    uint32_t rp = __atomic_load_n(&sRelayChan.tx.readPos, __ATOMIC_ACQUIRE);
    uint32_t need = 4u + align4((uint32_t)len);
    uint32_t used = wp - rp;

    if (cap - used < need) {
        sRelayChan.tx.dropped++;
        pthread_mutex_unlock(&sTxLock);
        return;
    }

    uint32_t off = wp % cap;
    uint32_t first = cap - off;
    uint32_t ulen = (uint32_t)len;
    if (first >= 4u) {
        memcpy(sRelayChan.tx.data + off, &ulen, 4u);
    } else {
        uint8_t tmp[4];
        memcpy(tmp, &ulen, 4u);
        memcpy(sRelayChan.tx.data + off, tmp, first);
        memcpy(sRelayChan.tx.data, tmp + first, 4u - first);
    }
    uint32_t pOff = (off + 4u) % cap;
    uint32_t pFirst = cap - pOff;
    if (pFirst >= ulen) {
        memcpy(sRelayChan.tx.data + pOff, data, ulen);
    } else {
        memcpy(sRelayChan.tx.data + pOff, data, pFirst);
        memcpy(sRelayChan.tx.data, data + pFirst, ulen - pFirst);
    }

    __atomic_store_n(&sRelayChan.tx.writePos, wp + need, __ATOMIC_RELEASE);
    pthread_mutex_unlock(&sTxLock);

#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnRelayFlush === 'function') {
            Module.__bt3OnRelayFlush();
        }
    });
#endif
}

int WebNet_RelayRecv(uint8_t *out, int maxLen) {
    int st = __atomic_load_n(&sRelayChan.state, __ATOMIC_ACQUIRE);
    if (st == 0 || st == -1) {
        return -1;
    }

    uint32_t cap = sRelayChan.rx.cap;
    uint32_t rp = __atomic_load_n(&sRelayChan.rx.readPos, __ATOMIC_RELAXED);
    uint32_t wp = __atomic_load_n(&sRelayChan.rx.writePos, __ATOMIC_ACQUIRE);
    if (wp == rp) {
        return 0;
    }

    uint32_t off = rp % cap;
    uint32_t first = cap - off;
    uint32_t plen = 0;
    if (first >= 4u) {
        memcpy(&plen, sRelayChan.rx.data + off, 4u);
    } else {
        uint8_t tmp[4];
        memcpy(tmp, sRelayChan.rx.data + off, first);
        memcpy(tmp + first, sRelayChan.rx.data, 4u - first);
        memcpy(&plen, tmp, 4u);
    }

    uint32_t step = 4u + align4(plen);
    if (wp - rp < step || plen > 65536u) {
        __atomic_store_n(&sRelayChan.rx.readPos, wp, __ATOMIC_RELEASE);
        return 0;
    }

    int copyLen = (int)plen > maxLen ? maxLen : (int)plen;
    if (out != NULL && copyLen > 0) {
        uint32_t pOff = (off + 4u) % cap;
        uint32_t pFirst = cap - pOff;
        if (pFirst >= (uint32_t)copyLen) {
            memcpy(out, sRelayChan.rx.data + pOff, (size_t)copyLen);
        } else {
            memcpy(out, sRelayChan.rx.data + pOff, pFirst);
            memcpy(out + pFirst, sRelayChan.rx.data, (size_t)copyLen - pFirst);
        }
    }

    __atomic_store_n(&sRelayChan.rx.readPos, rp + step, __ATOMIC_RELEASE);
    return copyLen;
}

void WebNet_RelayClose(void) {
    __atomic_store_n(&sRelayChan.state, 0, __ATOMIC_RELEASE);
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnRelayClose === 'function') {
            Module.__bt3OnRelayClose();
        }
    });
#endif
}
