#include "ir_logic.h"

#include <string.h>

namespace vega {

int clampTarget(int c) { return c < AC_MIN_C ? AC_MIN_C : c > AC_MAX_C ? AC_MAX_C : c; }

AcState merge(const AcState& last, const AcChange& ch) {
  AcState s = last;
  if (ch.hasPower) s.power = ch.power;
  if (ch.hasMode) s.mode = ch.mode;
  if (ch.hasTarget) s.target = ch.target;
  if (ch.hasFan) s.fan = ch.fan;
  s.target = clampTarget(s.target);
  return s;
}

static const char* const MODES[] = {"cool", "heat", "dry", "fan", "auto"};
static const char* const FANS[] = {"auto", "low", "medium", "high"};

bool parseMode(const char* s, AcMode& out) {
  for (uint8_t i = 0; s && i < 5; i++)
    if (strcmp(s, MODES[i]) == 0) return out = static_cast<AcMode>(i), true;
  return false;
}

bool parseFan(const char* s, FanSpeed& out) {
  for (uint8_t i = 0; s && i < 4; i++)
    if (strcmp(s, FANS[i]) == 0) return out = static_cast<FanSpeed>(i), true;
  return false;
}

const char* modeName(AcMode m) { return MODES[static_cast<uint8_t>(m)]; }
const char* fanName(FanSpeed f) { return FANS[static_cast<uint8_t>(f)]; }

bool daikinProtocol(const char* name) {
  static const char* const OK[] = {"DAIKIN", "DAIKIN2", "DAIKIN64", "DAIKIN128", "DAIKIN152", "DAIKIN160", "DAIKIN176", "DAIKIN216", "DAIKIN312"};
  for (const char* p : OK)
    if (name && strcmp(name, p) == 0) return true;
  return false;
}

bool LearnWindow::expired(uint32_t nowMs) {
  if (!open_ || nowMs - startMs_ < len_) return false;
  open_ = false;
  return true;
}

bool SendLimiter::allow(uint32_t nowMs) {
  if (any_ && nowMs - lastMs_ < gapMs_) return false;
  if (!any_ || nowMs - windowStartMs_ >= 60000) {
    windowStartMs_ = nowMs;
    inWindow_ = 0;
  }
  if (inWindow_ >= perMinute_) return false;
  inWindow_++;
  any_ = true;
  lastMs_ = nowMs;
  return true;
}

}  // namespace vega
