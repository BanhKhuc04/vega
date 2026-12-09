// Brief 0036: a board's own health on `vega/<room>/<id>/diag` (docs/contract.md v21): firmware, Wi-Fi signal, seconds
// since boot. Plain C++, no Arduino: `pio test -e native` runs it.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

namespace vega {

// Writes the `diag` JSON into `out`; RSSI is held to -127..0 as the contract asks. False if `out` is too small.
inline bool diagJson(char* out, size_t n, const char* fw, int rssi, uint32_t uptimeS) {
  if (rssi > 0) rssi = 0;
  if (rssi < -127) rssi = -127;
  const int w = snprintf(out, n, "{\"v\":1,\"fw\":\"%s\",\"rssi\":%d,\"uptime_s\":%lu}", fw, rssi, (unsigned long)uptimeS);
  return w > 0 && (size_t)w < n;
}

}  // namespace vega
