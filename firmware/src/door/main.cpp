// Fingerprint door lock (brief 0025): R503/AS608 on UART2, 12 V fail-secure strike through a MOSFET, exit button
// inside, enrol button in the box. A match opens the lock on the spot (no network needed), then VEGAS hears who.
#include <Adafruit_Fingerprint.h>
#include <Arduino.h>
#include <ArduinoJson.h>

#include "door_logic.h"
#include "secrets.h"
#if defined(OTA_PASS) && !defined(OTA_PASS_DOOR)
#error "secrets.h has one OTA_PASS for every board: give each its own, OTA_PASS_DOOR here (firmware/include/secrets.example.h)"
#endif
#ifndef OTA_PASS_DOOR
#define OTA_PASS_DOOR ""  // a secrets.h from before M23: no firmware over Wi-Fi
#endif
static_assert(sizeof(OTA_PASS_DOOR) == 1 || sizeof(OTA_PASS_DOOR) > 16, "OTA_PASS_DOOR: \"\" (USB only) or at least 16 characters");
#include "vega_net.h"
#ifndef MQTT_DOOR_PASS
#error "secrets.h is from before one MQTT user per board: add MQTT_DOOR_PASS (firmware/include/secrets.example.h)"
#endif
#ifndef PORTAL_PASS_DOOR
#error "secrets.h is from before the Wi-Fi setup page: add PORTAL_PASS_DOOR, \"\" for none (firmware/include/secrets.example.h)"
#endif
#ifndef MQTT_HOST_DOOR
#error "the door lock needs its own MQTT_HOST_DOOR, the Pi's bare IP (brief 0042 E1; firmware/include/secrets.example.h)"
#endif
static_assert(vega::ipv4Shape(MQTT_HOST_DOOR), "MQTT_HOST_DOOR must be the Pi's IP (like 192.168.0.243), never a name such as vega.local: anyone on the Wi-Fi can answer mDNS (brief 0042 E1)");
static_assert(sizeof(PORTAL_PASS_DOOR) == 1 || (sizeof(PORTAL_PASS_DOOR) > 12 && sizeof(PORTAL_PASS_DOOR) <= 64),
              "PORTAL_PASS_DOOR: \"\" (no setup page) or 12 to 63 characters");

// --- this device (wiring: docs/decisions/0025-esp-plant-fingerprint.md, section 5) ---
static const char* META = R"({"v":1,"kind":"esp32","room_name":"Entry","name":"Front door","aliases":["cửa chính","front door"],"risk":"high"})";
static const int PIN_LOCK = 26;    // MOSFET gate, HIGH = strike powered = open (10 kOhm to GND keeps it locked while booting)
static const int PIN_EXIT = 25;    // exit button inside, to GND
static const int PIN_ENROL = 33;   // enrol button in the box, to GND
static const int FINGER_MAX = 127; // template ids 1..127 fit every AS608/R307/R503
// open 5 s; 5 failed matches in a row lock fingers out for 60 s; enrol/delete wait 30 s for the button
static const vega::DoorConfig CFG = {5000, 5, 60000, 30000};

static VegaNet net({WIFI_SSID, WIFI_PASS, MQTT_HOST_DOOR, MQTT_PORT, "door", MQTT_DOOR_PASS, "entry", "door", META});
static Adafruit_Fingerprint finger(&Serial2);  // UART2: RX GPIO16, TX GPIO17
static vega::Door door(CFG);
static bool sensorOk = false;
static bool dirty = true;  // state to publish

struct Button {
  explicit Button(int p) : pin(p) {}
  int pin;
  bool down = false;
  uint32_t changedMs = 0;
  // True once per press (30 ms debounce).
  bool pressed(uint32_t now) {
    const bool low = digitalRead(pin) == LOW;
    if (low == down || now - changedMs < 30) return false;
    down = low;
    changedMs = now;
    return low;
  }
};
static Button enrolBtn(PIN_ENROL);

// The exit button has its own task (finding 76, decision 0025 E8): loop() can sit up to 3 s in an MQTT connect while the
// broker is down, and a 100-300 ms press there was never seen. This task samples every 10 ms, needs 3 LOW samples in a row
// (a spike on the button wire from the strike is not a press), powers the strike at once, and leaves the timer and the
// event to service(). Once per press: re-armed only after 5 HIGH samples in a row, so a contact that chatters is one press.
static volatile bool exitPending = false;
static void exitTask(void*) {
  uint8_t low = 0, high = 5;
  for (;;) {
    if (digitalRead(PIN_EXIT) == LOW) {
      high = 0;
      if (low < 3 && ++low == 3) {
        exitPending = true;
        digitalWrite(PIN_LOCK, HIGH);
      }
    } else if (low < 3) {
      low = 0;  // not a press yet: idle spikes never add up
    } else if (high < 5 && ++high == 5) {
      low = 0;
    }
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

static void onSet(char*, uint8_t* payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len) || doc["v"].as<int>() != 1) return;
  const uint32_t now = millis();
  if (doc["unlock"].is<bool>() && doc["unlock"].as<bool>()) {  // only the brain may write `set` (ACL), and only after the owner confirmed (E10)
    door.unlock(now);
    net.event("\"event\":\"unlock\",\"by\":\"remote\"");
    return;
  }
  const vega::Op op = doc["enroll"].is<int>() ? vega::Op::Enroll : doc["delete"].is<int>() ? vega::Op::Delete : vega::Op::None;
  const int id = op == vega::Op::Enroll ? doc["enroll"].as<int>() : doc["delete"].as<int>();
  if (op == vega::Op::None || id < 1 || id > FINGER_MAX) return;
  door.arm(now, op, id);
  Serial.printf("[door] %s #%d: press the enrol button within 30 s\n", op == vega::Op::Enroll ? "enrol" : "delete", id);
}

static void led(uint8_t mode, uint8_t color) { finger.LEDcontrol(mode, 100, color, 3); }  // R503 ring; AS608 ignores it

// Everything that must keep working while a finger is being enrolled: the exit button, the lock timer, MQTT.
static void service(uint32_t now) {
  static bool wasOpen = false, wasLockedOut = false, wasOnline = false;
  static uint32_t lastPub = 0;
  if (exitPending) {  // before net.loop(), which can block: the timer starts with the press
    exitPending = false;
    door.unlock(now);
    net.event("\"event\":\"unlock\",\"by\":\"button\"");
  }
  const bool online = net.loop();
  const bool open = door.tick(now);
  digitalWrite(PIN_LOCK, open || exitPending ? HIGH : LOW);  // a press that came in just now is not undone before it is counted
  if (open != wasOpen || door.lockedOut() != wasLockedOut || (online && !wasOnline) || now - lastPub >= 60000) dirty = true;
  wasOpen = open;
  wasLockedOut = door.lockedOut();
  wasOnline = online;
  if (dirty && online) {
    char json[64];
    snprintf(json, sizeof json, "{\"v\":1,\"locked\":%s,\"lockout\":%s}", open ? "false" : "true", door.lockedOut() ? "true" : "false");
    net.state(json);
    dirty = false;
    lastPub = now;
  }
}

static bool waitFinger(bool present, uint32_t timeoutMs) {
  const uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    service(millis());
    const uint8_t p = finger.getImage();
    if (present ? p == FINGERPRINT_OK : p == FINGERPRINT_NOFINGER) return true;
    delay(50);
  }
  return false;
}

static bool enrol(int id) {
  Serial.printf("[door] enrol #%d: place the finger\n", id);
  led(FINGERPRINT_LED_BREATHING, FINGERPRINT_LED_BLUE);
  if (!waitFinger(true, 15000) || finger.image2Tz(1) != FINGERPRINT_OK) return false;
  Serial.println("[door] lift the finger");
  if (!waitFinger(false, 10000)) return false;
  Serial.println("[door] place the same finger again");
  if (!waitFinger(true, 15000) || finger.image2Tz(2) != FINGERPRINT_OK) return false;
  return finger.createModel() == FINGERPRINT_OK && finger.storeModel(id) == FINGERPRINT_OK;
}

static void onEnrolButton(uint32_t now) {
  int id = 0;
  const vega::Op op = door.takeArmed(now, &id);
  char fields[48];
  if (op == vega::Op::None) {
    Serial.println("[door] enrol button: nothing to do (send enroll/delete first)");
    return;
  }
  if (op == vega::Op::Delete) {
    const bool ok = finger.deleteModel(id) == FINGERPRINT_OK;
    Serial.printf("[door] delete #%d %s\n", id, ok ? "done" : "failed");
    snprintf(fields, sizeof fields, "\"event\":\"deleted\",\"finger\":%d", id);
    if (ok) net.event(fields);
    return;
  }
  const bool ok = enrol(id);
  Serial.printf("[door] enrol #%d %s\n", id, ok ? "done" : "failed");
  led(FINGERPRINT_LED_FLASHING, ok ? FINGERPRINT_LED_BLUE : FINGERPRINT_LED_RED);
  snprintf(fields, sizeof fields, "\"event\":\"%s\",\"finger\":%d", ok ? "enrolled" : "enroll_failed", id);
  net.event(fields);
}

// One scan. A finger must be lifted before the next one counts, so holding it does not add up to a lockout.
static void scan(uint32_t now) {
  static bool lifted = true;
  const uint8_t p = finger.getImage();
  if (p == FINGERPRINT_NOFINGER) lifted = true;
  if (p != FINGERPRINT_OK || !lifted) return;
  lifted = false;
  if (finger.image2Tz() != FINGERPRINT_OK) return;  // a smudged or misplaced finger is not a failed attempt
  const uint8_t r = finger.fingerSearch();
  // a template stored outside 1..FINGER_MAX (vendor tool, a previous owner) is not one of ours: it opens nothing
  const bool ours = r == FINGERPRINT_OK && finger.fingerID >= 1 && finger.fingerID <= FINGER_MAX;
  char fields[64];
  if (ours && door.match(now)) {
    led(FINGERPRINT_LED_FLASHING, FINGERPRINT_LED_BLUE);
    snprintf(fields, sizeof fields, "\"event\":\"unlock\",\"by\":\"finger\",\"finger\":%u", finger.fingerID);
    net.event(fields);
  } else if (r == FINGERPRINT_NOTFOUND || (r == FINGERPRINT_OK && !ours)) {
    led(FINGERPRINT_LED_FLASHING, FINGERPRINT_LED_RED);
    Serial.printf("[door] no match (%u in a row)\n", door.tries() + 1);
    if (door.noMatch(now)) {
      snprintf(fields, sizeof fields, "\"event\":\"lockout\",\"tries\":%u", door.tries());
      net.event(fields);
    }
  }
}

void setup() {
  pinMode(PIN_LOCK, OUTPUT);
  digitalWrite(PIN_LOCK, LOW);
  pinMode(PIN_EXIT, INPUT_PULLUP);
  pinMode(PIN_ENROL, INPUT_PULLUP);
  Serial.begin(115200);
  finger.begin(57600);
  sensorOk = finger.verifyPassword();
  Serial.printf("[door] fingerprint sensor %s\n", sensorOk ? "found" : "NOT found: check wiring (TX->GPIO16, RX->GPIO17)");
  net.portal(PORTAL_PASS_DOOR);  // brief 0042
  net.ipOnly();                  // brief 0042 E1: no mDNS or DNS for the lock until MQTT has TLS
  net.ota(OTA_PASS_DOOR, [] { return door.open(); });  // M23
  xTaskCreatePinnedToCore(exitTask, "exit", 2048, nullptr, 2, nullptr, ARDUINO_RUNNING_CORE);  // before the network can block
  net.begin(onSet);
}

void loop() {
  const uint32_t now = millis();
  service(now);
  if (enrolBtn.pressed(now)) onEnrolButton(now);
  if (sensorOk && !door.lockedOut()) scan(now);
}
