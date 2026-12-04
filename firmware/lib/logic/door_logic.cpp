#include "door_logic.h"

namespace vega {

bool Door::tick(uint32_t now) {
  if (open_ && now - openFromMs_ >= c_.unlockMs) open_ = false;
  if (lockedOut_ && now - lockoutFromMs_ >= c_.lockoutMs) {
    lockedOut_ = false;
    tries_ = 0;
  }
  if (armed_ != Op::None && now - armFromMs_ >= c_.armMs) armed_ = Op::None;
  return open_;
}

bool Door::match(uint32_t now) {
  if (lockedOut_) return false;
  tries_ = 0;
  unlock(now);
  return true;
}

bool Door::noMatch(uint32_t now) {
  if (lockedOut_) return false;
  if (++tries_ < c_.maxTries) return false;
  lockedOut_ = true;
  lockoutFromMs_ = now;
  return true;
}

void Door::unlock(uint32_t now) {
  open_ = true;
  openFromMs_ = now;
}

void Door::arm(uint32_t now, Op op, int id) {
  armed_ = op;
  armId_ = id;
  armFromMs_ = now;
}

Op Door::takeArmed(uint32_t now, int* id) {
  if (armed_ == Op::None || now - armFromMs_ >= c_.armMs) return armed_ = Op::None;
  const Op op = armed_;
  *id = armId_;
  armed_ = Op::None;
  return op;
}

}  // namespace vega
