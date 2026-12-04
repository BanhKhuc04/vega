// Copy to secrets.h (git ignores it) and fill in. Both devices read it.
#pragma once

#define WIFI_SSID "your-wifi"
#define WIFI_PASS "your-wifi-password"
// the Pi's address on the LAN; port 1883 (plain MQTT stays open on the LAN for the ESPs, docs/security.md)
#define MQTT_HOST "192.168.1.10"
#define MQTT_PORT 1883
// user `device` and MQTT_DEVICE_PASS from infra/pi/.env; "" and "" for the dev broker (npm run broker)
#define MQTT_USER "device"
#define MQTT_PASS "change-me"
// firmware over Wi-Fi (M23, firmware/flash-ota.sh): a long random password of its own, "" = USB only
#define OTA_PASS ""
