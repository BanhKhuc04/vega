// Wi-Fi and MQTT for a VEGAS device, as docs/contract.md says: topics vega/<room>/<id>/<leaf>, retained `meta` and
// `state`, `availability` "online" with "offline" as the Last Will, events not retained. Never blocks for long, so the
// device keeps doing its job while the network or the Pi is down (brief 0025 E4).
#pragma once
#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>

#include "ota_logic.h"

struct VegaConfig {
  const char* ssid;
  const char* wifiPass;
  const char* host;
  uint16_t port;
  const char* user;  // the board's own MQTT user, named after its id (infra/pi/mosquitto/acl)
  const char* pass;  // "" = broker without authentication (the dev broker)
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
  // A firmware that came over Wi-Fi is kept after 2 min on MQTT; never there in 10 min, the old one boots (0027 R1).
  bool loop();
  // Firmware over Wi-Fi (M23): ArduinoOTA on port 3232 with this password; "" = no OTA. While `busy()` (watering, the
  // door open) uploads are not served, so they time out on the PC. Call before begin().
  void ota(const char* password, bool (*busy)()) {
    otaPass_ = password;
    otaBusy_ = busy;
  }
  // Retained `state`.
  void state(const char* json);
  // The `meta` JSON the config points at has changed (the air conditioner learned its remote): sends it again, retained.
  void metaChanged();
  // Not retained `event`. `fields` are the JSON members after v and ts, e.g. "\"event\":\"tank_empty\"".
  // Kept (up to 8) while offline and sent on reconnect, with the time it happened once NTP has given the time.
  void event(const char* fields);

 private:
  bool serve();
  void diag();
  String topic(const char* leaf) const;
  VegaConfig c_;
  WiFiClient wifi_;
  PubSubClient mqtt_;
  uint32_t lastTryMs_ = 0, backoffMs_ = 5000, diagMs_ = 0;
  bool tried_ = false;
  const char* otaPass_ = "";
  bool (*otaBusy_)() = nullptr;
  bool otaStarted_ = false;
  bool pending_ = false;  // running a new firmware the bootloader will roll back unless we keep it
  vega::OtaCheck check_{120000, 600000};
  String queue_[8];
  uint8_t queued_ = 0;
};
