#include "vega_net.h"

#include <ArduinoOTA.h>
#include <esp_ota_ops.h>
#include <esp_timer.h>
#include <time.h>

#include "diag_logic.h"

#ifndef VEGA_FW
#define VEGA_FW "dev"  // platformio.ini sets it from the repo's commit (fw_version.py)
#endif

// Overrides the core's weak default: we decide whether a new firmware is kept, not the core at startup.
extern "C" bool verifyRollbackLater() { return true; }

String VegaNet::topic(const char* leaf) const { return String("vega/") + c_.room + "/" + c_.id + "/" + leaf; }

void VegaNet::begin(MQTT_CALLBACK_SIGNATURE) {
  WiFi.setHostname((String("vega-") + c_.id).c_str());  // before mode(): the ESP32 core ignores it afterwards
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(c_.ssid, c_.wifiPass);
  configTime(0, 0, "pool.ntp.org", "time.google.com");  // UTC, only for the `ts` of events
  mqtt_.setServer(c_.host, c_.port);
  mqtt_.setBufferSize(512);  // meta with aliases does not fit the default 256
  mqtt_.setSocketTimeout(2);
  mqtt_.setCallback(callback);
  const esp_partition_t* run = esp_ota_get_running_partition();
  esp_ota_img_states_t st;
  pending_ = esp_ota_get_state_partition(run, &st) == ESP_OK && st == ESP_OTA_IMG_PENDING_VERIFY;
  Serial.printf("[ota] running %s%s\n", run->label, pending_ ? ", new: kept after 2 min on MQTT, else back to the old one" : "");
}

bool VegaNet::loop() {
  const bool up = serve();
  if (!pending_ || (otaBusy_ && otaBusy_())) return up;  // never reboot mid-watering or with the door open
  const vega::OtaVerdict v = check_.tick(millis(), up);
  if (v == vega::OtaVerdict::Keep) {
    esp_ota_mark_app_valid_cancel_rollback();
    pending_ = false;
    Serial.println("[ota] new firmware kept");
  } else if (v == vega::OtaVerdict::Rollback) {
    Serial.println("[ota] no MQTT in 10 min: back to the previous firmware");
    esp_ota_mark_app_invalid_rollback_and_reboot();  // returns only if there is no other firmware to go back to
    pending_ = false;
  }
  return up;
}

bool VegaNet::serve() {
  if (WiFi.status() != WL_CONNECTED) return false;  // Wi-Fi reconnects on its own
  if (otaPass_[0] != '\0') {
    if (!otaStarted_) {
      ArduinoOTA.setHostname((String("vega-") + c_.id).c_str());
      ArduinoOTA.setPassword(otaPass_);  // a wrong password is refused by the ESP32's OTA itself
      ArduinoOTA.onStart([]() { Serial.println("[ota] update starting"); });
      ArduinoOTA.onError([](ota_error_t e) { Serial.printf("[ota] update failed (%u)\n", e); });
      ArduinoOTA.begin();
      otaStarted_ = true;
      Serial.printf("[ota] ready as vega-%s.local:3232\n", c_.id);
    }
    // while the pump runs or the door is open an update would freeze it mid-way: not served, the PC side times out
    if (!(otaBusy_ && otaBusy_())) ArduinoOTA.handle();
  }
  if (!mqtt_.connected()) {
    const uint32_t now = millis();
    if (tried_ && now - lastTryMs_ < backoffMs_) return false;
    tried_ = true;
    lastTryMs_ = now;
    const String avail = topic("availability");
    const String id = String("vega-") + c_.room + "-" + c_.id;
    const bool auth = c_.pass[0] != '\0';  // no password: the dev broker (npm run broker), no login
    if (!mqtt_.connect(id.c_str(), auth ? c_.user : nullptr, auth ? c_.pass : nullptr, avail.c_str(), 0, true, "offline")) {
      Serial.printf("[net] mqtt %s:%u refused or unreachable (state %d), retry in %lu s\n", c_.host, c_.port, mqtt_.state(), (unsigned long)(backoffMs_ / 1000));
      backoffMs_ = backoffMs_ >= 30000 ? 60000 : backoffMs_ * 2;
      return false;
    }
    backoffMs_ = 5000;
    mqtt_.publish(topic("meta").c_str(), c_.meta, true);
    mqtt_.publish(avail.c_str(), "online", true);
    mqtt_.subscribe(topic("set").c_str());
    Serial.printf("[net] mqtt connected as %s\n", id.c_str());
    diag();
  }
  mqtt_.loop();
  if (millis() - diagMs_ >= 60000) diag();
  const String ev = topic("event");
  uint8_t sent = 0;
  while (sent < queued_ && mqtt_.publish(ev.c_str(), queue_[sent].c_str(), false)) sent++;
  for (uint8_t i = sent; i < queued_; i++) queue_[i - sent] = queue_[i];
  queued_ -= sent;
  return mqtt_.connected();
}

// Retained `diag` (brief 0036): firmware, Wi-Fi signal, seconds since boot (64-bit timer: no 49-day wrap like millis()).
void VegaNet::diag() {
  diagMs_ = millis();
  char json[96];
  if (vega::diagJson(json, sizeof json, VEGA_FW, WiFi.RSSI(), (uint32_t)(esp_timer_get_time() / 1000000))) mqtt_.publish(topic("diag").c_str(), json, true);
}

void VegaNet::state(const char* json) {
  if (mqtt_.connected()) mqtt_.publish(topic("state").c_str(), json, true);
}

void VegaNet::metaChanged() {
  if (mqtt_.connected()) mqtt_.publish(topic("meta").c_str(), c_.meta, true);
}

void VegaNet::event(const char* fields) {
  char ts[32] = "";
  const time_t t = time(nullptr);
  if (t > 1700000000) {  // NTP has answered at least once
    struct tm tm;
    gmtime_r(&t, &tm);
    strftime(ts, sizeof ts, ",\"ts\":\"%Y-%m-%dT%H:%M:%SZ\"", &tm);
  }
  const String json = String("{\"v\":1") + ts + "," + fields + "}";
  Serial.printf("[net] event %s\n", json.c_str());
  if (queued_ == 8) {  // full: the oldest goes
    for (uint8_t i = 1; i < 8; i++) queue_[i - 1] = queue_[i];
    queued_--;
  }
  queue_[queued_++] = json;  // sent by the next loop()
}
