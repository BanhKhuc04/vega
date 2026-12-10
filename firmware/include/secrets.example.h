// Copy to secrets.h (git ignores it) and fill in. Every board reads it.
#pragma once

#define WIFI_SSID "your-wifi"
#define WIFI_PASS "your-wifi-password"
// the Pi 4's LAN address, kept fixed in the router (DHCP reservation, docs/pi-setup.md); port 1883 (plain MQTT stays open on the LAN for the ESPs, docs/security.md)
#define MQTT_HOST "192.168.1.10"
#define MQTT_PORT 1883
// each board logs in as its own user, named after its id (plant, door, ac), with MQTT_PLANT_PASS, MQTT_DOOR_PASS,
// MQTT_AC_PASS from infra/pi/.env; "" for the dev broker (npm run broker), which then needs no login
#define MQTT_PLANT_PASS "change-me"
#define MQTT_DOOR_PASS "change-me"
#define MQTT_AC_PASS "change-me"
// firmware over Wi-Fi (M23, firmware/flash-ota.sh): one password per board, like MQTT, so the plant board on the balcony
// (anyone can take it and read its flash) never carries the door lock's. At least 16 random characters, "" = USB only.
// Make one with: openssl rand -hex 16
#define OTA_PASS_PLANT ""
#define OTA_PASS_DOOR ""
#define OTA_PASS_AC ""
