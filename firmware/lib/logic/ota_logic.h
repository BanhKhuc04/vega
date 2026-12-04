// R1 (brief 0027): a firmware that came over Wi-Fi is kept only after it has served MQTT for a while; one that never
// gets there is sent back to the previous firmware. Plain C++, no Arduino: `pio test -e native` runs it.
#pragma once
#include <stdint.h>

namespace vega {

enum class OtaVerdict : uint8_t { Wait, Keep, Rollback };

class OtaCheck {
 public:
  OtaCheck(uint32_t keepMs, uint32_t giveUpMs) : keepMs_(keepMs), giveUpMs_(giveUpMs) {}
  // Call every loop with millis() since boot and whether MQTT is connected.
  OtaVerdict tick(uint32_t now, bool online) {
    if (!online) {
      up_ = false;
      // a firmware still connected at the deadline gets the chance to finish its keep period
      return now >= giveUpMs_ ? OtaVerdict::Rollback : OtaVerdict::Wait;
    }
    if (!up_) {
      up_ = true;
      since_ = now;
    }
    return now - since_ >= keepMs_ ? OtaVerdict::Keep : OtaVerdict::Wait;
  }

 private:
  uint32_t keepMs_, giveUpMs_, since_ = 0;
  bool up_ = false;
};

}  // namespace vega
