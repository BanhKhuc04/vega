// Brief 0042: how a board finds the Pi without a fixed IP (an `*.local` MQTT host goes through mDNS), what the Wi-Fi
// setup page accepts, and when that page opens. Plain C++, no Arduino: `pio test -e native` runs it.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace vega {

// "vega.local" -> writes "vega" (what MDNS.queryHost wants) and returns true; an IP or any other name returns false.
inline bool mdnsName(const char* host, char* out, size_t n) {
  const size_t len = strlen(host);
  static const char kSuffix[] = ".local";
  const size_t s = sizeof kSuffix - 1;
  if (len <= s || len - s >= n) return false;
  for (size_t i = 0; i < s; i++) {
    char c = host[len - s + i];
    if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
    if (c != kSuffix[i]) return false;
  }
  memcpy(out, host, len - s);
  out[len - s] = '\0';
  return true;
}

// An SSID: 1..32 bytes, no control characters (UTF-8 names like "Phòng 302" are fine).
inline bool validSsid(const char* s) {
  const size_t len = strlen(s);
  if (len < 1 || len > 32) return false;
  for (size_t i = 0; i < len; i++)
    if ((uint8_t)s[i] < 0x20 || (uint8_t)s[i] == 0x7f) return false;
  return true;
}

// A WPA2 passphrase: 8..63 printable ASCII characters, as the standard says.
inline bool validWifiPass(const char* s) {
  const size_t len = strlen(s);
  if (len < 8 || len > 63) return false;
  for (size_t i = 0; i < len; i++)
    if (s[i] < 0x20 || s[i] > 0x7e) return false;
  return true;
}

// The MQTT host: a name or an IPv4 address, 1..63 of [A-Za-z0-9.-], not starting or ending with '.' or '-'.
inline bool validHost(const char* s) {
  const size_t len = strlen(s);
  if (len < 1 || len > 63) return false;
  for (size_t i = 0; i < len; i++) {
    const char c = s[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-')) return false;
  }
  return s[0] != '.' && s[0] != '-' && s[len - 1] != '.' && s[len - 1] != '-';
}

// `s` made safe inside an HTML attribute value or text. False (and `out` empty) if `out` is too small.
inline bool htmlEscape(const char* s, char* out, size_t n) {
  size_t w = 0;
  for (; *s; s++) {
    const char* r = nullptr;
    switch (*s) {
      case '&': r = "&amp;"; break;
      case '<': r = "&lt;"; break;
      case '>': r = "&gt;"; break;
      case '"': r = "&quot;"; break;
      case '\'': r = "&#39;"; break;
    }
    const size_t k = r ? strlen(r) : 1;
    if (w + k >= n) {
      if (n) out[0] = '\0';
      return false;
    }
    if (r) memcpy(out + w, r, k);
    else out[w] = *s;
    w += k;
  }
  if (!n) return false;
  out[w] = '\0';
  return true;
}

enum class PortalStep : uint8_t { None, Open, Close };

// The setup access point opens after `downMs` without Wi-Fi. While it is open the board stops trying its saved Wi-Fi (an
// ESP32 searching for its router hops channels and drops the phone on the setup page); after `idleMs` with nobody on
// it the page closes and the saved Wi-Fi gets another `downMs`, so a router that was only rebooting is found again.
// "Nobody on it" counts page requests, not phones joined to the access point: a phone that joined once rejoins on its
// own whenever the router is down, and would otherwise keep the board off its Wi-Fi for good.
class PortalClock {
 public:
  PortalClock(uint32_t downMs, uint32_t idleMs) : downMs_(downMs), idleMs_(idleMs) {}
  // Call every loop with millis(), whether Wi-Fi is up and whether the setup page served a request since the last call.
  PortalStep tick(uint32_t now, bool wifiUp, bool used) {
    if (!started_) {
      started_ = true;
      since_ = now;
    }
    if (open_) {
      if (used) since_ = now;
      if (now - since_ < idleMs_) return PortalStep::None;
      open_ = false;
      since_ = now;
      return PortalStep::Close;
    }
    if (wifiUp) {
      since_ = now;
      return PortalStep::None;
    }
    if (now - since_ < downMs_) return PortalStep::None;
    open_ = true;
    since_ = now;
    return PortalStep::Open;
  }
  bool open() const { return open_; }

 private:
  uint32_t downMs_, idleMs_, since_ = 0;
  bool started_ = false, open_ = false;
};

}  // namespace vega
