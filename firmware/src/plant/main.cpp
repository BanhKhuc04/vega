// Plant waterer (brief 0025): capacitive soil sensor, 5 V pump through a MOSFET, optional float switch.
// Waters on its own below a threshold, so the plant does not depend on the Pi; VEGAS can ask for N seconds.
#include <Arduino.h>
#include <ArduinoJson.h>

#include "plant_logic.h"
#include "secrets.h"
#if defined(OTA_PASS) && !defined(OTA_PASS_PLANT)
#error "secrets.h has one OTA_PASS for every board: give each its own, OTA_PASS_PLANT here (firmware/include/secrets.example.h)"
#endif
#ifndef OTA_PASS_PLANT
#define OTA_PASS_PLANT ""  // a secrets.h from before M23: no firmware over Wi-Fi
#endif
static_assert(sizeof(OTA_PASS_PLANT) == 1 || sizeof(OTA_PASS_PLANT) > 16, "OTA_PASS_PLANT: \"\" (USB only) or at least 16 characters");
#include "vega_net.h"
#ifndef MQTT_PLANT_PASS
#error "secrets.h is from before one MQTT user per board: add MQTT_PLANT_PASS (firmware/include/secrets.example.h)"
#endif
#ifndef PORTAL_PASS_PLANT
#error "secrets.h is from before the Wi-Fi setup page: add PORTAL_PASS_PLANT, \"\" for none (firmware/include/secrets.example.h)"
#endif
static_assert(sizeof(PORTAL_PASS_PLANT) == 1 || (sizeof(PORTAL_PASS_PLANT) > 12 && sizeof(PORTAL_PASS_PLANT) <= 64),
              "PORTAL_PASS_PLANT: \"\" (no setup page) or 12 to 63 characters");

// --- this device (wiring: docs/decisions/0025-esp-plant-fingerprint.md, section 5) ---
static const char* META = R"({"v":1,"kind":"esp32","room_name":"Balcony","name":"Plant","aliases":["cây","chậu cây","plant"]})";
static const int PIN_SOIL = 34;  // ADC1: ADC2 does not work while Wi-Fi is on
static const int PIN_PUMP = 26;  // MOSFET gate, HIGH = pump on (10 kOhm to GND keeps it off while booting)
static const int PIN_TANK = 27;  // float switch to GND: closed (LOW) = water; open or a broken wire reads as empty
static const bool HAS_TANK_SWITCH = true;
// Calibration (firmware/README.md): raw ADC with the sensor in dry air and in a glass of water. Every sensor differs.
static const int SOIL_DRY_RAW = 2800;
static const int SOIL_WET_RAW = 1200;
// below 35 % water 8 s; one run at most 30 s; automatic waterings 30 min apart; 120 s of pumping per day
static const vega::PlantConfig CFG = {35, 8, 30, 30 * 60, 120};

static VegaNet net({WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, "plant", MQTT_PLANT_PASS, "balcony", "plant", META});
static vega::Plant plant(CFG);
static int soilPct = -1;
static bool tankEmpty = false;
static bool dirty = true;  // state to publish

static void onSet(char*, uint8_t* payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len) || doc["v"].as<int>() != 1) return;
  if (doc["hold_h"].is<int>()) {  // v14 (M20): rain is coming, no automatic watering for a while
    const int h = doc["hold_h"].as<int>();
    if (h < 0 || h > 24) return;
    plant.hold(millis(), h);
    Serial.printf("[plant] VEGAS paused automatic watering for %d h\n", h);
    return;
  }
  if (!doc["water_s"].is<int>()) return;
  const int s = doc["water_s"].as<int>();
  if (s < 0 || s > 30) return;  // outside the contract
  const uint16_t got = plant.request(millis(), s, tankEmpty);
  Serial.printf("[plant] VEGAS asked %d s, watering %u s\n", s, got);
  dirty = true;
}

static void readSensors() {
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(PIN_SOIL);
  const int raw = sum / 16;
  const int pct = vega::soilRawOk(raw) ? vega::soilPercent(raw, SOIL_DRY_RAW, SOIL_WET_RAW) : -1;
  const bool empty = HAS_TANK_SWITCH && digitalRead(PIN_TANK) == HIGH;
  Serial.printf("[plant] soil raw %d = %d %%, tank %s\n", raw, pct, empty ? "empty" : "ok");
  if (empty && !tankEmpty) net.event("\"event\":\"tank_empty\"");
  if (empty != tankEmpty || abs(pct - soilPct) >= 2) dirty = true;
  tankEmpty = empty;
  soilPct = pct;
}

static void publishState() {
  char json[96];
  int n = snprintf(json, sizeof json, "{\"v\":1,\"watering\":%s", plant.watering() ? "true" : "false");
  if (soilPct >= 0) n += snprintf(json + n, sizeof json - n, ",\"soil_pct\":%d", soilPct);
  if (HAS_TANK_SWITCH) n += snprintf(json + n, sizeof json - n, ",\"tank_empty\":%s", tankEmpty ? "true" : "false");
  snprintf(json + n, sizeof json - n, "}");
  net.state(json);
}

void setup() {
  pinMode(PIN_PUMP, OUTPUT);
  digitalWrite(PIN_PUMP, LOW);
  pinMode(PIN_TANK, INPUT_PULLUP);
  Serial.begin(115200);
  analogReadResolution(12);
  net.portal(PORTAL_PASS_PLANT);  // brief 0042
  net.ota(OTA_PASS_PLANT, [] { return plant.watering(); });  // M23
  net.begin(onSet);
  readSensors();
}

void loop() {
  static uint32_t lastRead = 0, lastPub = 0;
  static bool wasOnline = false, wasWatering = false;
  const uint32_t now = millis();
  const bool online = net.loop();
  if (now - lastRead >= 2000) {
    lastRead = now;
    readSensors();
  }
  const bool pump = plant.tick(now, soilPct, tankEmpty);
  digitalWrite(PIN_PUMP, pump ? HIGH : LOW);
  if (pump != wasWatering) Serial.printf("[plant] pump %s\n", pump ? "on" : "off");
  if (pump != wasWatering || (online && !wasOnline) || now - lastPub >= 60000) dirty = true;
  wasWatering = pump;
  wasOnline = online;
  if (dirty && online) {
    publishState();
    dirty = false;
    lastPub = now;
  }
}
