#ifndef WEB_VFS_H
#define WEB_VFS_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
    WEB_VFS_OP_STAT = 1,
    WEB_VFS_OP_READ = 2,
};

#define WEB_VFS_DATA_CAP (1024u * 1024u) /* 1 MB RPC transfer buffer */
#define WEB_VFS_PATH_CAP 512u

/* Shared memory layout exposed to JS via WebBT3_GetVfsChannelPtr(). */
typedef struct WebVfsChannel {
    int32_t state;      /* 0=idle, 1=pending(worker waiting), 2=done */
    int32_t op;         /* WEB_VFS_OP_STAT or WEB_VFS_OP_READ */
    int32_t seq;        /* monotonic request counter */
    int32_t status;     /* 0=ok, <0=error / not found */
    uint32_t offset;    /* byte offset for READ */
    uint32_t length;    /* requested bytes (<= WEB_VFS_DATA_CAP) */
    int32_t resultLen;  /* size for STAT, bytes read for READ */
    int32_t reserved;
    char path[WEB_VFS_PATH_CAP];
    uint8_t data[WEB_VFS_DATA_CAP];
} WebVfsChannel;

void WebVfs_SetEnabled(int enabled);
int WebVfs_IsEnabled(void);
uintptr_t WebVfs_GetChannelAddr(void);

long WebVfs_FileSize(const char *rel);
size_t WebVfs_ReadAt(const char *rel, long offset, void *buf, size_t bytes);
uint8_t *WebVfs_ReadFileAlloc(const char *rel, size_t *outSize);
FILE *WebVfs_OpenFile(const char *rel, long *outSize);
void WebVfs_SyncSaves(void);

#ifdef __cplusplus
}
#endif

#endif /* WEB_VFS_H */
