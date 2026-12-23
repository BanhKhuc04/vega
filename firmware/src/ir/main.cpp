// Infrared air conditioner bridge (brief 0032): drives the owner's Daikin over IR with the full state (power, mode,
// setpoint, fan), learns which Daikin protocol the remote speaks, and follows the real remote when it hears it.
// IR is one-way: the state it reports is the last command, not read from the unit.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <IRac.h>
#include <IRrecv.h>
#include <IRremoteESP8266.h>
#include <IRutils.h>
#include <Preferences.h>

#include "ir_logic.h"
#include "secrets.h"
#if defined(OTA_PASS) && !defined(OTA_PASS_AC)
#error "secrets.h has one OTA_PASS for every board: give each its own, OTA_PASS_AC here (firmware/include/secrets.example.h)"
#endif
#ifndef OTA_PASS_AC
#define OTA_PASS_AC ""  // a secrets.h from before M23: no firmware over Wi-Fi
#endif
static_assert(sizeof(OTA_PASS_AC) == 1 || sizeof(OTA_PASS_AC) > 16, "OTA_PASS_AC: \"\" (USB only) or at least 16 characters");
#include "vega_net.h"
#ifndef MQTT_AC_PASS
#error "secrets.h is from before one MQTT user per board: add MQTT_AC_PASS (firmware/include/secrets.example.h)"
#endif
#ifndef PORTAL_PASS_AC
#error "secrets.h is from before the Wi-Fi setup page: add PORTAL_PASS_AC, \"\" for none (firmware/include/secrets.example.h)"
#endif
static_assert(sizeof(PORTAL_PASS_AC) == 1 || (sizeof(PORTAL_PASS_AC) > 12 && sizeof(PORTAL_PASS_AC) <= 64),
              "PORTAL_PASS_AC: \"\" (no setup page) or 12 to 63 characters");

// --- this device (wiring: docs/decisions/0032-esp-ir-remote.md, section 5) ---
static const char* META_HEAD = R"({"v":1,"kind":"esp32","room_name":"Bedroom","name":"Điều hoà","aliases":["điều hoà","máy lạnh","máy điều hoà","air con"],"risk":"low","oneway":true)";
static const int PIN_IR_LED = 4;   // S8050 base through 470 Ohm (10 kOhm to GND keeps the LEDs off while booting)
static const int PIN_IR_RECV = 27; // VS1838B / TSOP38238 OUT
static const int PIN_STATUS = 2;   // the board's blue LED: blinks while learning
// A Daikin frame is several sections a few tens of ms apart: a long timeout and a big buffer, as IRrecvDumpV2 uses for A/C.
static const uint16_t RECV_BUFFER = 1024;
static const uint8_t RECV_TIMEOUT_MS = 50;

static char meta[360];
static VegaNet net({WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, "ac", MQTT_AC_PASS, "bedroom", "ac", meta});
static IRac ac(PIN_IR_LED);
static IRrecv recv(PIN_IR_RECV, RECV_BUFFER, RECV_TIMEOUT_MS, true);
static decode_results heard;
static Preferences prefs;

static String protocol;   // learned from the remote, "" = not yet
static int16_t model = -1;
static vega::AcState cur;  // what VEGAS last sent (or the real remote last set)
static stdAc::state_t full;  // everything else of the frame (swing, Powerful…), as the real remote last set it (IR3)
static vega::AcState pending;
static bool wantSend = false, dirty = true;
static vega::LearnWindow learn;
static vega::SendLimiter limiter;

static stdAc::opmode_t toStd(vega::AcMode m) {
  switch (m) {
    case vega::AcMode::Cool: return stdAc::opmode_t::kCool;
    case vega::AcMode::Heat: return stdAc::opmode_t::kHeat;
    case vega::AcMode::Dry: return stdAc::opmode_t::kDry;
    case vega::AcMode::Fan: return stdAc::opmode_t::kFan;
    default: return stdAc::opmode_t::kAuto;
  }
}
static stdAc::fanspeed_t toStd(vega::FanSpeed f) {
  switch (f) {
    case vega::FanSpeed::Low: return stdAc::fanspeed_t::kLow;
    case vega::FanSpeed::Medium: return stdAc::fanspeed_t::kMedium;
    case vega::FanSpeed::High: return stdAc::fanspeed_t::kHigh;
    default: return stdAc::fanspeed_t::kAuto;
  }
}
// What the real remote set, in the contract's words. A frame with power off may carry no mode: the last one stays.
static void fromStd(const stdAc::state_t& s) {
  cur.power = s.power;
  switch (s.mode) {
    case stdAc::opmode_t::kCool: cur.mode = vega::AcMode::Cool; break;
    case stdAc::opmode_t::kHeat: cur.mode = vega::AcMode::Heat; break;
    case stdAc::opmode_t::kDry: cur.mode = vega::AcMode::Dry; break;
    case stdAc::opmode_t::kFan: cur.mode = vega::AcMode::Fan; break;
    case stdAc::opmode_t::kAuto: cur.mode = vega::AcMode::Auto; break;
    default: break;
  }
  cur.target = vega::clampTarget(lroundf(s.degrees));
  switch (s.fanspeed) {
    case stdAc::fanspeed_t::kAuto: cur.fan = vega::FanSpeed::Auto; break;
    case stdAc::fanspeed_t::kMin:
    case stdAc::fanspeed_t::kLow: cur.fan = vega::FanSpeed::Low; break;
    case stdAc::fanspeed_t::kHigh:
    case stdAc::fanspeed_t::kMax: cur.fan = vega::FanSpeed::High; break;
    default: cur.fan = vega::FanSpeed::Medium; break;
  }
}

static void buildMeta() {
  if (protocol.length()) snprintf(meta, sizeof meta, "%s,\"ac_protocol\":\"%s\"}", META_HEAD, protocol.c_str());
  else snprintf(meta, sizeof meta, "%s}", META_HEAD);
}

static void save() {
  prefs.putBytes("state", &cur, sizeof cur);
}

static void publishState() {
  char json[128];
  snprintf(json, sizeof json, "{\"v\":1,\"power\":%s,\"mode\":\"%s\",\"target_c\":%d,\"fan_speed\":\"%s\"}", cur.power ? "true" : "false", vega::modeName(cur.mode), cur.target,
           vega::fanName(cur.fan));
  net.state(json);
}

static void send(const vega::AcState& s) {
  full.protocol = strToDecodeType(protocol.c_str());
  full.model = model;
  full.power = s.power;
  full.mode = toStd(s.mode);
  full.celsius = true;
  full.degrees = s.target;
  full.fanspeed = toStd(s.fan);
  recv.disableIRIn();  // not hearing our own frame (IR8)
  const bool ok = ac.sendAc(full, nullptr);
  recv.enableIRIn();
  Serial.printf("[ac] sent %s %s %d C fan %s (%s)%s\n", s.power ? "on" : "off", vega::modeName(s.mode), s.target, vega::fanName(s.fan), protocol.c_str(), ok ? "" : ": not sent, protocol unsupported");
  if (!ok) return;
  cur = s;
  save();
  dirty = true;
}

static void onSet(char*, uint8_t* payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len) || doc["v"].as<int>() != 1) return;
  if (doc["learn"].is<const char*>()) {
    if (strcmp(doc["learn"].as<const char*>(), "protocol") != 0 || doc.size() != 2) return;
    learn.start(millis());
    Serial.println("[ac] learning: press a button of the remote within 15 s");
    return;
  }
  vega::AcChange ch;
  for (JsonPair kv : doc.as<JsonObject>()) {  // any field outside the contract: the whole message is dropped
    const char* k = kv.key().c_str();
    JsonVariant val = kv.value();
    if (strcmp(k, "v") == 0) continue;
    if (strcmp(k, "power") == 0 && val.is<bool>()) ch.hasPower = true, ch.power = val.as<bool>();
    else if (strcmp(k, "mode") == 0 && vega::parseMode(val.as<const char*>(), ch.mode)) ch.hasMode = true;
    else if (strcmp(k, "fan_speed") == 0 && vega::parseFan(val.as<const char*>(), ch.fan)) ch.hasFan = true;
    else if (strcmp(k, "target_c") == 0 && val.is<int>() && val.as<int>() >= vega::AC_MIN_C && val.as<int>() <= vega::AC_MAX_C) ch.hasTarget = true, ch.target = val.as<int>();
    else return Serial.printf("[ac] ignored set: bad field %s\n", k), void();
  }
  if (!(ch.hasPower || ch.hasMode || ch.hasTarget || ch.hasFan)) return;
  if (!protocol.length()) return Serial.println("[ac] ignored set: remote not learned yet"), void();
  pending = vega::merge(wantSend ? pending : cur, ch);
  wantSend = true;  // sent by loop() once the limiter allows; a newer set before that replaces it
}

static void onFrame() {
  if (heard.rawlen < 20) return;  // a blip of the room's lights, not a remote
  const decode_type_t type = heard.decode_type;
  const String name = typeToString(type);
  if (learn.open()) {
    learn.close();
    if (type == decode_type_t::UNKNOWN || heard.overflow) return net.event("\"event\":\"learn_failed\",\"reason\":\"noise\""), void();
    if (!vega::daikinProtocol(name.c_str())) {
      Serial.printf("[ac] remote speaks %s: not a Daikin protocol VEGAS can send\n", name.c_str());
      return net.event("\"event\":\"learn_failed\",\"reason\":\"unknown\""), void();
    }
    stdAc::state_t s = full;
    if (!IRAcUtils::decodeToState(&heard, &s)) return net.event("\"event\":\"learn_failed\",\"reason\":\"noise\""), void();
    protocol = name;
    model = s.model;
    prefs.putString("proto", protocol);
    prefs.putShort("model", model);
    full = s;
    fromStd(s);
    save();
    buildMeta();
    net.metaChanged();
    net.event((String("\"event\":\"learned\",\"protocol\":\"") + protocol + "\"").c_str());
    dirty = true;
    return;
  }
  if (!protocol.length() || name != protocol) return;
  stdAc::state_t s = full;
  if (!IRAcUtils::decodeToState(&heard, &s)) return;
  full = s;  // the owner used the real remote: follow it, swing and the rest included (IR3, IR8)
  fromStd(s);
  save();
  dirty = true;
  Serial.printf("[ac] heard the remote: %s %s %d C\n", cur.power ? "on" : "off", vega::modeName(cur.mode), cur.target);
}

void setup() {
  pinMode(PIN_STATUS, OUTPUT);
  Serial.begin(115200);
  prefs.begin("ac", false);
  protocol = prefs.getString("proto", "");
  model = prefs.getShort("model", -1);
  if (prefs.getBytesLength("state") == sizeof cur) prefs.getBytes("state", &cur, sizeof cur);
  cur.target = vega::clampTarget(cur.target);
  full = ac.next;  // the library's defaults: swing, Powerful… off until the real remote is heard
  buildMeta();
  Serial.printf("[ac] protocol %s\n", protocol.length() ? protocol.c_str() : "not learned: say \"học remote điều hoà\"");
  recv.setUnknownThreshold(12);
  recv.enableIRIn();
  net.portal(PORTAL_PASS_AC);  // brief 0042
  net.ota(OTA_PASS_AC, [] { return learn.open() || wantSend; });  // M23
  net.begin(onSet);
}

void loop() {
  static uint32_t lastPub = 0;
  static bool wasOnline = false;
  const uint32_t now = millis();
  const bool online = net.loop();
  if (recv.decode(&heard)) {
    onFrame();
    recv.resume();
  }
  if (learn.expired(now)) net.event("\"event\":\"learn_failed\",\"reason\":\"timeout\"");
  digitalWrite(PIN_STATUS, learn.open() && (now / 250) % 2 ? HIGH : LOW);
  if (wantSend && limiter.allow(now)) {
    wantSend = false;
    send(pending);
  }
  if ((online && !wasOnline) || now - lastPub >= 60000) dirty = true;
  wasOnline = online;
  if (dirty && online) {
    publishState();
    dirty = false;
    lastPub = now;
  }
}
