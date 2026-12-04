// Decisions of the fingerprint door lock (brief 0025 E7-E9). Plain C++, no Arduino: `pio test -e native` runs it.
// Times are millis() values compared by difference; tick() clears expired states so nothing comes back after a wrap.
#pragma once
#include <stdint.h>

namespace vega {

struct DoorConfig {
  uint32_t unlockMs;   // one unlock keeps the lock open this long
  uint8_t maxTries;    // failed matches in a row before a lockout
  uint32_t lockoutMs;  // fingers are ignored this long
  uint32_t armMs;      // after an enrol/delete command, the enrol button must be pressed within this window
};

enum class Op : uint8_t { None, Enroll, Delete };

class Door {
 public:
  explicit Door(const DoorConfig& c) : c_(c) {}
  // Call every loop. Returns true while the lock must be powered (open).
  bool tick(uint32_t nowMs);
  // A finger matched a stored template: opens, unless locked out. Returns whether it opened.
  bool match(uint32_t nowMs);
  // A finger was read and matched nothing. Returns true when this attempt starts a lockout.
  bool noMatch(uint32_t nowMs);
  // Exit button or a confirmed remote unlock: always opens, lockout or not (the way out never depends on the scanner).
  void unlock(uint32_t nowMs);
  bool open() const { return open_; }
  bool lockedOut() const { return lockedOut_; }
  uint8_t tries() const { return tries_; }
  // An enrol/delete command arrived: wait for the enrol button.
  void arm(uint32_t nowMs, Op op, int id);
  // The enrol button was pressed: the armed operation if its window is still open (then disarmed), else Op::None.
  Op takeArmed(uint32_t nowMs, int* id);

 private:
  DoorConfig c_;
  bool open_ = false, lockedOut_ = false;
  uint32_t openFromMs_ = 0, lockoutFromMs_ = 0, armFromMs_ = 0;
  uint8_t tries_ = 0;
  Op armed_ = Op::None;
  int armId_ = 0;
};

}  // namespace vega
