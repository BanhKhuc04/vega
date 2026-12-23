#include "vega_net.h"

#include <ArduinoOTA.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WebServer.h>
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
  Preferences nvs;
  ssid_ = c_.ssid;
  wifiPass_ = c_.wifiPass;
  host_ = c_.host;
  if (nvs.begin("vega-net", true)) {  // false = nothing saved yet: the values the firmware was built with
    if (nvs.isKey("ssid")) {
      ssid_ = nvs.getString("ssid", ssid_);
      wifiPass_ = nvs.getString("pass", "");
    }
    host_ = nvs.getString("host", host_);
    nvs.end();
    Serial.printf("[net] Wi-Fi %s, MQTT %s (saved by the setup page)\n", ssid_.c_str(), host_.c_str());
  }
  WiFi.setHostname((String("vega-") + c_.id).c_str());  // before mode(): the ESP32 core ignores it afterwards
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(ssid_.c_str(), wifiPass_.c_str());
  configTime(0, 0, "pool.ntp.org", "time.google.com");  // UTC, only for the `ts` of events
  mqtt_.setServer(host_.c_str(), c_.port);  // a .local name is looked up again before each try (resolve())
  mqtt_.setBufferSize(512);  // meta with aliases does not fit the default 256
  mqtt_.setSocketTimeout(2);
  mqtt_.setCallback(callback);
  const esp_partition_t* run = esp_ota_get_running_partition();
  esp_ota_img_states_t st;
  pending_ = esp_ota_get_state_partition(run, &st) == ESP_OK && st == ESP_OTA_IMG_PENDING_VERIFY;
  Serial.printf("[ota] running %s%s\n", run->label, pending_ ? ", new: kept after 2 min on MQTT, else back to the old one" : "");
}

bool VegaNet::loop() {
  if (portalPass_[0] != '\0') {
    // idle = no page request: a phone that rejoins the access point on its own must not keep the board off its Wi-Fi
    const vega::PortalStep step = portalClock_.tick(millis(), WiFi.status() == WL_CONNECTED, pageUsed_);
    pageUsed_ = false;
    if (step == vega::PortalStep::Open) openPortal();
    if (step == vega::PortalStep::Retry) {
      // one try of the saved Wi-Fi beside the access point (a short scan; no auto-reconnect, so it stops if not found)
      WiFi.mode(WIFI_AP_STA);
      WiFi.begin(ssid_.c_str(), wifiPass_.c_str());
    }
    if (step == vega::PortalStep::Close) closePortal();
    if (web_) web_->handleClient();
  }
  // the setup page saved new values: they take effect on a restart, never mid-watering or with the door open
  if (restartAt_ && (int32_t)(millis() - restartAt_) >= 0 && !(otaBusy_ && otaBusy_())) ESP.restart();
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
    if (!resolve()) {
      backoffMs_ = backoffMs_ >= 30000 ? 60000 : backoffMs_ * 2;
      return false;
    }
    const bool auth = c_.pass[0] != '\0';  // no password: the dev broker (npm run broker), no login
    if (!mqtt_.connect(id.c_str(), auth ? c_.user : nullptr, auth ? c_.pass : nullptr, avail.c_str(), 0, true, "offline")) {
      Serial.printf("[net] mqtt %s:%u refused or unreachable (state %d), retry in %lu s\n", host_.c_str(), c_.port, mqtt_.state(), (unsigned long)(backoffMs_ / 1000));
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

// An MQTT host ending in .local is asked of mDNS before each try (brief 0042): the Pi keeps its name when the router
// gives it another address. Not found: the last address it had, if any. False = nowhere to connect to yet.
bool VegaNet::resolve() {
  if (ipOnly_) {
    if (vega::validIPv4(host_.c_str())) return true;
    Serial.printf("[net] MQTT host %s is not an IP: this board connects to a bare IPv4 address only (brief 0042 E1)\n", host_.c_str());
    return false;
  }
  char name[64];
  if (!vega::mdnsName(host_.c_str(), name, sizeof name)) return true;  // an IP or a DNS name: PubSubClient takes it as is
  if (!mdns_) mdns_ = MDNS.begin((String("vega-") + c_.id).c_str());  // ArduinoOTA may have started it already: harmless
  const IPAddress ip = MDNS.queryHost(name, 1500);                       // blocks up to 1.5 s, only between MQTT tries
  if ((uint32_t)ip != 0) {
    if ((uint32_t)ip != (uint32_t)lastIp_) Serial.printf("[net] %s is %s\n", host_.c_str(), ip.toString().c_str());
    lastIp_ = ip;
  } else {
    Serial.printf("[net] %s not found by mDNS%s\n", host_.c_str(), (uint32_t)lastIp_ ? ", trying its last address" : "");
    if (!(uint32_t)lastIp_) return false;
  }
  mqtt_.setServer(lastIp_, c_.port);
  return true;
}

// The board's own access point and setup page. Its saved Wi-Fi is not tried meanwhile: an ESP32 looking for its router
// hops channels and drops the phone on the page (PortalClock gives the saved Wi-Fi another minute when nobody comes).
void VegaNet::openPortal() {
  const String ap = String("VEGAS-") + c_.id;
  WiFi.setAutoReconnect(false);
  WiFi.disconnect();
  WiFi.mode(WIFI_AP);
  if (!WiFi.softAP(ap.c_str(), portalPass_)) {
    Serial.println("[net] setup access point did not start");
    return;
  }
  web_ = new WebServer(80);
  web_->on("/", HTTP_GET, [this]() {
    pageUsed_ = true;
    page("");
  });
  web_->on("/", HTTP_POST, [this]() {
    pageUsed_ = true;
    save();
  });
  web_->onNotFound([this]() {
    pageUsed_ = true;
    web_->sendHeader("Location", "http://192.168.4.1/");
    web_->send(302, "text/plain", "");
  });
  web_->begin();
  Serial.printf("[net] no Wi-Fi for a minute: setup page on access point %s, http://192.168.4.1\n", ap.c_str());
}

void VegaNet::closePortal() {
  if (web_) {
    web_->stop();
    delete web_;
    web_ = nullptr;
  }
  const bool up = WiFi.status() == WL_CONNECTED;  // a Retry got in: keep that connection
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  if (!up) WiFi.begin(ssid_.c_str(), wifiPass_.c_str());
  Serial.println(up ? "[net] saved Wi-Fi is back: setup page closed" : "[net] setup page closed (unused for 5 min): trying the saved Wi-Fi again");
}

// The form shows the saved network and MQTT host, never the saved password.
void VegaNet::page(const char* error) {
  char ssid[32 * 6 + 1], host[64 * 6 + 1];
  if (!vega::htmlEscape(ssid_.c_str(), ssid, sizeof ssid)) ssid[0] = '\0';
  if (!vega::htmlEscape(host_.c_str(), host, sizeof host)) host[0] = '\0';
  String h;
  h.reserve(1400);
  h += F("<!DOCTYPE html><html lang=vi><meta charset=utf-8><meta name=viewport content='width=device-width'><title>VEGAS ");
  h += c_.id;  // a constant of the firmware, not user input
  h += F("</title><style>body{font:16px sans-serif;max-width:26em;margin:2em auto;padding:0 1em}label{display:block;margin-top:1em}"
         "input{width:100%;padding:.5em;box-sizing:border-box}button{margin-top:1.5em;padding:.6em 1.2em}.e{color:#b00}</style><h1>VEGAS ");
  h += c_.id;
  h += F("</h1>");
  if (error[0]) {
    h += F("<p class=e>");
    h += error;  // one of the fixed messages in save()
    h += F("</p>");
  }
  h += F("<form method=post><label>Wi-Fi (SSID)<input name=ssid maxlength=32 required value=\"");
  h += ssid;
  h += F("\"></label><label>Mật khẩu Wi-Fi<input name=pass type=password maxlength=63 autocomplete=off placeholder='để trống = giữ mật khẩu đã lưu'></label>"
         "<label>MQTT host (máy Pi)<input name=host maxlength=63 required value=\"");
  h += host;
  h += ipOnly_ ? F("\" placeholder='192.168.0.243'></label><p>Chỉ nhận địa chỉ IP.</p><button>") : F("\"></label><button>");
  h += F("Lưu và khởi động lại</button></form>");
  web_->send(error[0] ? 400 : 200, "text/html; charset=utf-8", h);
}

void VegaNet::save() {
  const String ssid = web_->arg("ssid"), pass = web_->arg("pass"), host = web_->arg("host");
  if (!vega::validSsid(ssid.c_str())) return page("Tên Wi-Fi: 1 tới 32 byte, không có ký tự điều khiển.");
  if (pass.length() && !vega::validWifiPass(pass.c_str())) return page("Mật khẩu Wi-Fi: 8 tới 63 ký tự ASCII in được.");
  if (!vega::validHost(host.c_str())) return page("MQTT host: tên hoặc IP, chỉ chữ, số, dấu chấm và gạch ngang (ví dụ vega.local).");
  if (ipOnly_ && !vega::validIPv4(host.c_str())) return page("Mạch này chỉ nhận MQTT host là địa chỉ IP (ví dụ 192.168.0.243), không nhận tên như vega.local.");
  const String newPass = pass.length() ? pass : wifiPass_;  // blank = keep the password in use
  Preferences nvs;
  if (!nvs.begin("vega-net", false) || !nvs.putString("ssid", ssid) || nvs.putString("pass", newPass) != newPass.length() ||
      !nvs.putString("host", host)) {
    nvs.end();
    return page("Không lưu được vào bộ nhớ của mạch. Thử lại.");
  }
  nvs.end();
  web_->send(200, "text/html; charset=utf-8",
             F("<!DOCTYPE html><meta charset=utf-8><meta name=viewport content='width=device-width'><p>Đã lưu. Mạch khởi động lại và vào Wi-Fi mới.</p>"));
  Serial.printf("[net] setup page saved Wi-Fi %s, MQTT %s: restarting\n", ssid.c_str(), host.c_str());
  restartAt_ = millis() + 1000;  // lets the answer reach the phone first
  if (!restartAt_) restartAt_ = 1;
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
