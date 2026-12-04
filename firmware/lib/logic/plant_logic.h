// Watering decisions of the plant waterer (brief 0025 E5, E6). Plain C++, no Arduino: `pio test -e native` runs it.
// Times are millis() values; every comparison is a difference, so the 49-day wrap of millis() does no harm.
// shortcut: a gap longer than 49 days reads as short, so that one watering waits up to minGapS; harmless, no fix planned.
#pragma once
#include <stdint.h>

namespace vega {

// Soil moisture 0..100 % from a raw ADC value and two calibration points. A capacitive sensor reads higher when drier.
int soilPercent(int raw, int dryRaw, int wetRaw);
// A raw value at the rails is a loose or shorted wire, not a reading.
bool soilRawOk(int raw);

struct PlantConfig {
  int startBelowPct;   // automatic watering starts below this moisture
  uint16_t autoDoseS;  // length of one automatic watering
  uint16_t maxRunS;    // hard cap of one run, whoever asked
  uint32_t minGapS;    // automatic waterings start at least this long after the last one ended (and after boot)
  uint32_t dailyCapS;  // pump seconds per 24 h, whoever asked
};

class Plant {
 public:
  explicit Plant(const PlantConfig& c, uint32_t bootMs = 0) : c_(c), lastEndMs_(bootMs), dayStartMs_(bootMs) {}
  // Water for `seconds`, capped by maxRunS and what is left of the daily cap; 0 or less stops.
  // Returns the seconds granted, 0 when refused (tank empty, daily cap reached) or stopped.
  uint16_t request(uint32_t nowMs, int seconds, bool tankEmpty);
  // Call often. soilPct < 0 means no valid reading: no automatic watering. Returns true while the pump must run.
  bool tick(uint32_t nowMs, int soilPct, bool tankEmpty);
  // No automatic watering for `hours` from now (v14, M20: rain is coming); 0 ends the pause. Requests still water.
  void hold(uint32_t nowMs, int hours);
  bool watering() const { return watering_; }

 private:
  void rollDay(uint32_t nowMs);
  void stop(uint32_t nowMs);
  uint32_t usedMs(uint32_t nowMs) const;

  PlantConfig c_;
  bool watering_ = false;
  uint32_t startMs_ = 0, runMs_ = 0;
  // boot counts as a watering: a board that keeps rebooting (pump brown-out) never waters in a loop
  uint32_t lastEndMs_;
  uint32_t dayStartMs_, dayUsedMs_ = 0;
  uint32_t holdStartMs_ = 0, holdMs_ = 0;
};

}  // namespace vega
