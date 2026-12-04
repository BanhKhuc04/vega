// Wi-Fi and MQTT for a VEGAS device, as docs/contract.md says: topics vega/<room>/<id>/<leaf>, retained `meta` and
// `state`, `availability` "online" with "offline" as the Last Will, events not retained. Never blocks for long, so the
// device keeps doing its job while the network or the Pi is down (brief 0025 E4).
#pragma once
#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>

struct VegaConfig {
  const char* ssid;
  const char* wifiPass;
  const char* host;
  uint16_t port;
  const char* user;  // "" = broker without authentication (the dev broker)
  const char* pass;
  const char* room;
  const char* id;
  const char* meta;  // the full `meta` JSON
};

class VegaNet {
 public:
  explicit VegaNet(const VegaConfig& c) : c_(c), mqtt_(wifi_) {}
  // Starts Wi-Fi and NTP; `onSet` receives messages on the device's own `set` topic.
  void begin(MQTT_CALLBACK_SIGNATURE);
  // Call every loop: reconnects with back-off (5 s doubling to 60 s), then serves MQTT. True while connected.
  bool loop();
  // Firmware over Wi-Fi (M23): ArduinoOTA on port 3232 with this password; "" = no OTA. While `busy()` (watering, the
  // door open) uploads are not served, so they time out on the PC. Call before begin().
  void ota(const char* password, bool (*busy)()) {
    otaPass_ = password;
    otaBusy_ = busy;
  }
  // Retained `state`.
  void state(const char* json);
  // Not retained `event`. `fields` are the JSON members after v and ts, e.g. "\"event\":\"tank_empty\"".
  // Kept (up to 8) while offline and sent on reconnect, with the time it happened once NTP has given the time.
  void event(const char* fields);

 private:
  String topic(const char* leaf) const;
  VegaConfig c_;
  WiFiClient wifi_;
  PubSubClient mqtt_;
  uint32_t lastTryMs_ = 0, backoffMs_ = 5000;
  bool tried_ = false;
  const char* otaPass_ = "";
  bool (*otaBusy_)() = nullptr;
  bool otaStarted_ = false;
  String queue_[8];
  uint8_t queued_ = 0;
};
