#ifndef WEB_NET_H
#define WEB_NET_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define WEB_NET_URL_CAP 512u
#define WEB_NET_HTTP_REQ_CAP 4096u
#define WEB_NET_HTTP_RESP_CAP 32768u
#define WEB_NET_RING_CAP (256u * 1024u) /* 256 KB SPSC packet ring */

typedef struct WebNetHttpChannel {
    int32_t state;      /* 0=idle, 1=pending, 2=done */
    int32_t ok;         /* 1=success, 0=failed */
    int32_t statusCode; /* HTTP status */
    int32_t respLen;
    char url[WEB_NET_URL_CAP];
    char body[WEB_NET_HTTP_REQ_CAP];
    char resp[WEB_NET_HTTP_RESP_CAP];
} WebNetHttpChannel;

/* Packet ring: each packet is [uint32_t len][uint8_t payload[len]], aligned to 4 bytes. */
typedef struct WebNetRing {
    uint32_t writePos;
    uint32_t readPos;
    uint32_t cap;
    uint32_t dropped;
    uint8_t data[WEB_NET_RING_CAP];
} WebNetRing;

typedef struct WebNetRelayChannel {
    int32_t state;      /* 0=closed, 1=connecting, 2=open, -1=error */
    int32_t isHost;
    int32_t myId;
    int32_t cmdState;   /* 0=idle, 1=opening */
    char wsUrl[WEB_NET_URL_CAP];
    WebNetRing tx;      /* C -> JS */
    WebNetRing rx;      /* JS -> C */
} WebNetRelayChannel;

uintptr_t WebNet_GetHttpChannelAddr(void);
uintptr_t WebNet_GetRelayChannelAddr(void);

void WebNet_SetServiceUrl(const char *url);
const char *WebNet_GetServiceUrl(void);

int WebNet_HttpPost(const char *url, const char *json, char *out, int outSize);
int WebNet_RelayOpen(const char *wsUrl, int isHost, int myId);
void WebNet_RelaySend(const uint8_t *data, int len);
int WebNet_RelayRecv(uint8_t *out, int maxLen);
void WebNet_RelayClose(void);

#ifdef __cplusplus
}
#endif

#endif /* WEB_NET_H */
