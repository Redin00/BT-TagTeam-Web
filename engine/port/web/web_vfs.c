#define _GNU_SOURCE
#include "web_vfs.h"

#include <pthread.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <emscripten/threading.h>
#endif

static WebVfsChannel sVfsChan __attribute__((aligned(64)));
static pthread_mutex_t sVfsLock = PTHREAD_MUTEX_INITIALIZER;
static int sVfsEnabled = 0;

void WebVfs_SetEnabled(int enabled) {
    sVfsEnabled = enabled != 0;
}

int WebVfs_IsEnabled(void) {
    return sVfsEnabled;
}

uintptr_t WebVfs_GetChannelAddr(void) {
    return (uintptr_t)&sVfsChan;
}

static int vfs_rpc(int op, const char *rel, uint32_t offset, uint32_t length, void *outBuf, int32_t *outLen) {
    int32_t seq;
    if (!sVfsEnabled || rel == NULL || rel[0] == '\0') {
        return -1;
    }

    pthread_mutex_lock(&sVfsLock);

    snprintf(sVfsChan.path, sizeof(sVfsChan.path), "%s", rel);
    sVfsChan.op = op;
    sVfsChan.offset = offset;
    sVfsChan.length = length > WEB_VFS_DATA_CAP ? WEB_VFS_DATA_CAP : length;
    sVfsChan.status = -1;
    sVfsChan.resultLen = 0;
    seq = sVfsChan.seq + 1;
    sVfsChan.seq = seq;

    __atomic_store_n(&sVfsChan.state, 1, __ATOMIC_RELEASE);

#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3OnVfsRequest === 'function') {
            Module.__bt3OnVfsRequest($0);
        }
    }, (int32_t)(uintptr_t)&sVfsChan);

    while (__atomic_load_n(&sVfsChan.state, __ATOMIC_ACQUIRE) == 1) {
        emscripten_futex_wait((void *)&sVfsChan.state, 1, -1.0);
    }
#else
    __atomic_store_n(&sVfsChan.state, 2, __ATOMIC_RELEASE);
#endif

    int32_t st = sVfsChan.status;
    int32_t rlen = sVfsChan.resultLen;
    if (st == 0 && op == WEB_VFS_OP_READ && outBuf != NULL && rlen > 0) {
        if ((uint32_t)rlen > sVfsChan.length) {
            rlen = (int32_t)sVfsChan.length;
        }
        memcpy(outBuf, sVfsChan.data, (size_t)rlen);
    }
    if (outLen != NULL) {
        *outLen = rlen;
    }
    __atomic_store_n(&sVfsChan.state, 0, __ATOMIC_RELEASE);
    pthread_mutex_unlock(&sVfsLock);
    return st;
}

long WebVfs_FileSize(const char *rel) {
    int32_t len = -1;
    if (vfs_rpc(WEB_VFS_OP_STAT, rel, 0, 0, NULL, &len) != 0) {
        return -1;
    }
    return (long)len;
}

size_t WebVfs_ReadAt(const char *rel, long offset, void *buf, size_t bytes) {
    size_t total = 0;
    if (offset < 0 || buf == NULL || bytes == 0) {
        return 0;
    }
    while (total < bytes) {
        size_t want = bytes - total;
        if (want > WEB_VFS_DATA_CAP) {
            want = WEB_VFS_DATA_CAP;
        }
        int32_t got = 0;
        if (vfs_rpc(WEB_VFS_OP_READ, rel, (uint32_t)(offset + (long)total), (uint32_t)want,
                    (uint8_t *)buf + total, &got) != 0 || got <= 0) {
            break;
        }
        total += (size_t)got;
        if ((size_t)got < want) {
            break;
        }
    }
    return total;
}

uint8_t *WebVfs_ReadFileAlloc(const char *rel, size_t *outSize) {
    long sz = WebVfs_FileSize(rel);
    if (sz < 0) {
        return NULL;
    }
    uint8_t *buf = (uint8_t *)malloc((size_t)sz + 1u);
    if (buf == NULL) {
        return NULL;
    }
    size_t got = sz > 0 ? WebVfs_ReadAt(rel, 0, buf, (size_t)sz) : 0;
    if (got != (size_t)sz) {
        free(buf);
        return NULL;
    }
    buf[sz] = 0;
    if (outSize != NULL) {
        *outSize = (size_t)sz;
    }
    return buf;
}

typedef struct WebVfsCookie {
    char rel[WEB_VFS_PATH_CAP];
    long size;
    long pos;
} WebVfsCookie;

static ssize_t cookie_read(void *ctx, char *buf, size_t size) {
    WebVfsCookie *c = (WebVfsCookie *)ctx;
    if (c == NULL || c->pos >= c->size) {
        return 0;
    }
    long avail = c->size - c->pos;
    size_t want = (long)size > avail ? (size_t)avail : size;
    size_t got = WebVfs_ReadAt(c->rel, c->pos, buf, want);
    c->pos += (long)got;
    return (ssize_t)got;
}

static int cookie_seek(void *ctx, off_t *offset, int whence) {
    WebVfsCookie *c = (WebVfsCookie *)ctx;
    off_t next = 0;
    if (c == NULL || offset == NULL) {
        return -1;
    }
    if (whence == SEEK_SET) {
        next = *offset;
    } else if (whence == SEEK_CUR) {
        next = (off_t)c->pos + *offset;
    } else if (whence == SEEK_END) {
        next = (off_t)c->size + *offset;
    } else {
        return -1;
    }
    if (next < 0) {
        return -1;
    }
    c->pos = (long)next;
    *offset = next;
    return 0;
}

static int cookie_close(void *ctx) {
    free(ctx);
    return 0;
}

FILE *WebVfs_OpenFile(const char *rel, long *outSize) {
    long sz = WebVfs_FileSize(rel);
    if (sz < 0) {
        return NULL;
    }
    WebVfsCookie *c = (WebVfsCookie *)calloc(1, sizeof(WebVfsCookie));
    if (c == NULL) {
        return NULL;
    }
    snprintf(c->rel, sizeof(c->rel), "%s", rel);
    c->size = sz;
    c->pos = 0;
    cookie_io_functions_t fns = { cookie_read, NULL, cookie_seek, cookie_close };
    FILE *fp = fopencookie(c, "rb", fns);
    if (fp == NULL) {
        free(c);
        return NULL;
    }
    if (outSize != NULL) {
        *outSize = sz;
    }
    return fp;
}

void WebVfs_SyncSaves(void) {
#ifdef __EMSCRIPTEN__
    MAIN_THREAD_ASYNC_EM_ASM({
        if (typeof Module !== 'undefined' && typeof Module.__bt3SyncSaves === 'function') {
            Module.__bt3SyncSaves();
        }
    });
#endif
}
