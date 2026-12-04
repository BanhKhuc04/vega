#include "plant_logic.h"

namespace vega {

static const uint32_t DAY_MS = 86400000UL;

int soilPercent(int raw, int dryRaw, int wetRaw) {
  if (dryRaw == wetRaw) return 0;
  long pct = (long)(dryRaw - raw) * 100 / (dryRaw - wetRaw);
  return pct < 0 ? 0 : pct > 100 ? 100 : (int)pct;
}

bool soilRawOk(int raw) { return raw > 100 && raw < 4000; }

void Plant::rollDay(uint32_t now) {
  if (now - dayStartMs_ < DAY_MS) return;
  dayStartMs_ = now;
  dayUsedMs_ = 0;
}

uint32_t Plant::usedMs(uint32_t now) const { return dayUsedMs_ + (watering_ ? now - startMs_ : 0); }

void Plant::stop(uint32_t now) {
  dayUsedMs_ += now - startMs_;
  watering_ = false;
  lastEndMs_ = now;
}

uint16_t Plant::request(uint32_t now, int seconds, bool tankEmpty) {
  rollDay(now);
  if (watering_) stop(now);
  if (seconds <= 0 || tankEmpty) return 0;
  const uint32_t capMs = c_.dailyCapS * 1000UL;
  const uint32_t used = usedMs(now);
  uint32_t ms = (uint32_t)(seconds > c_.maxRunS ? c_.maxRunS : seconds) * 1000UL;
  if (used >= capMs) return 0;
  if (ms > capMs - used) ms = capMs - used;
  if (ms < 1000) return 0;
  watering_ = true;
  startMs_ = now;
  runMs_ = ms;
  return (uint16_t)(ms / 1000);
}

void Plant::hold(uint32_t now, int hours) {
  holdStartMs_ = now;
  holdMs_ = hours > 0 ? (uint32_t)(hours > 24 ? 24 : hours) * 3600000UL : 0;
}

bool Plant::tick(uint32_t now, int soilPct, bool tankEmpty) {
  rollDay(now);
  if (watering_) {
    if (tankEmpty || now - startMs_ >= runMs_) stop(now);  // request() already fit runMs_ into the daily cap
  } else if (soilPct >= 0 && soilPct < c_.startBelowPct && !tankEmpty && now - lastEndMs_ >= c_.minGapS * 1000UL && now - holdStartMs_ >= holdMs_) {
    request(now, c_.autoDoseS, tankEmpty);
  }
  return watering_;
}

}  // namespace vega
