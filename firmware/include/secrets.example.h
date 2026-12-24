// Copy to secrets.h (git ignores it) and fill in. Every board reads it.
#pragma once

#define WIFI_SSID "your-wifi"
#define WIFI_PASS "your-wifi-password"
// the Pi 4 by its mDNS name (avahi on the Pi, brief 0042): found again on every reconnect, so a new router or a new DHCP
// address needs no reflash. A plain IP still works. Port 1883: off the LAN until
// MQTT_LAN_IP is set in infra/pi/.env (plain MQTT, no TLS yet; docs/security.md §1)
#define MQTT_HOST "vega.local"
// The door lock never uses a name (brief 0042 E1): on a shared Wi-Fi any machine can answer mDNS for vega.local, then
// collect the lock's MQTT password and send it "unlock". Its own entry, the Pi's bare IP (keep it fixed in the router if
// you can; the lock's setup page below changes it without USB). Only an IP builds. Back to vega.local once MQTT has TLS.
#define MQTT_HOST_DOOR "192.168.1.10"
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
// Wi-Fi setup page (brief 0042): after a minute without Wi-Fi the board opens its own access point VEGAS-<id> (VEGAS-plant,
// VEGAS-door, VEGAS-ac) with this password, and a page at http://192.168.4.1 that sets the Wi-Fi and MQTT_HOST without
// USB (kept in the board's NVS, used before WIFI_SSID, WIFI_PASS and MQTT_HOST above). One per board, like OTA: whoever
// knows it can point that board at another broker. 12 to 63 characters, "" = no setup page.
// Make one with: openssl rand -hex 8
#define PORTAL_PASS_PLANT ""
#define PORTAL_PASS_DOOR ""
#define PORTAL_PASS_AC ""
