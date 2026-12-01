#ifndef WEB_BRIDGE_H
#define WEB_BRIDGE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

extern int gWebTouchEnabled;
extern float gWebMasterVolume;
extern float gWebBgmVolume;
extern float gWebSfxVolume;

uintptr_t WebBT3_GetFrameMailboxPtr(void);
void WebBT3_NotifyReady(void);
void WebBT3_NotifyError(const char *msg);
void WebBT3_WaitUntilStarted(void);
void WebBT3_TickTelemetry(unsigned frameCount);

#ifdef __cplusplus
}
#endif

#endif /* WEB_BRIDGE_H */
