// Decisions of the infrared air conditioner bridge (brief 0032). Plain C++, no Arduino: `pio test -e native` runs it.
// Times are millis() values; every comparison is a difference, so the 49-day wrap of millis() does no harm.
#pragma once
#include <stdint.h>

namespace vega {

static const int AC_MIN_C = 16;
static const int AC_MAX_C = 30;

enum class AcMode : uint8_t { Cool, Heat, Dry, Fan, Auto };
enum class FanSpeed : uint8_t { Auto, Low, Medium, High };

// What VEGAS sets (IR2). Swing, Powerful, timers come from the real remote and are kept by main.cpp (IR3).
struct AcState {
  bool power = false;
  AcMode mode = AcMode::Cool;
  int target = 26;
  FanSpeed fan = FanSpeed::Auto;
};

// The fields of one `set`; has* = the field was in the message.
struct AcChange {
  bool hasPower = false, power = false;
  bool hasMode = false;
  AcMode mode = AcMode::Cool;
  bool hasTarget = false;
  int target = 26;
  bool hasFan = false;
  FanSpeed fan = FanSpeed::Auto;
};

int clampTarget(int c);
// The last state with the fields of `ch` on top; the setpoint kept in 16-30.
AcState merge(const AcState& last, const AcChange& ch);

// Contract words <-> enums. parse* return false for a word outside the contract.
bool parseMode(const char* s, AcMode& out);
bool parseFan(const char* s, FanSpeed& out);
const char* modeName(AcMode m);
const char* fanName(FanSpeed f);

// A protocol name the bridge accepts from the remote (IR5, IR6): the Daikin family that IRremoteESP8266's IRac can
// send in full. DAIKIN200 is decoded by the library but IRac cannot send it, so it is refused (IR7, later).
bool daikinProtocol(const char* name);

// The 15 s learning window (IR5).
class LearnWindow {
 public:
  explicit LearnWindow(uint32_t lengthMs = 15000) : len_(lengthMs) {}
  void start(uint32_t nowMs) {
    open_ = true;
    startMs_ = nowMs;
  }
  void close() { open_ = false; }
  bool open() const { return open_; }
  // True exactly once, on the first call after the window ran out.
  bool expired(uint32_t nowMs);

 private:
  uint32_t len_, startMs_ = 0;
  bool open_ = false;
};

// IR12: frames at least `gapMs` apart and at most `perMinute` a minute, so a command repeated by mistake does not make
// the indoor unit beep without end.
class SendLimiter {
 public:
  SendLimiter(uint32_t gapMs = 1000, uint8_t perMinute = 10) : gapMs_(gapMs), perMinute_(perMinute) {}
  // True if a frame may go now; it is then counted.
  bool allow(uint32_t nowMs);

 private:
  uint32_t gapMs_;
  uint8_t perMinute_;
  bool any_ = false;
  uint32_t lastMs_ = 0, windowStartMs_ = 0;
  uint8_t inWindow_ = 0;
};

}  // namespace vega
