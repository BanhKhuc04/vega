// pio test -e native: mDNS host names, what the Wi-Fi setup page accepts, and when it opens (brief 0042), no board needed.
#include <string.h>
#include <unity.h>

#include "net_logic.h"

void setUp() {}
void tearDown() {}

void test_local_names_go_to_mdns() {
  char out[32];
  TEST_ASSERT_TRUE(vega::mdnsName("vega.local", out, sizeof out));
  TEST_ASSERT_EQUAL_STRING("vega", out);
  TEST_ASSERT_TRUE(vega::mdnsName("Vega-Pi.LOCAL", out, sizeof out));
  TEST_ASSERT_EQUAL_STRING("Vega-Pi", out);
}

void test_ips_and_other_names_do_not() {
  char out[32];
  TEST_ASSERT_FALSE(vega::mdnsName("192.168.0.243", out, sizeof out));
  TEST_ASSERT_FALSE(vega::mdnsName("vega.lan", out, sizeof out));
  TEST_ASSERT_FALSE(vega::mdnsName(".local", out, sizeof out));
  TEST_ASSERT_FALSE(vega::mdnsName("vegalocal", out, sizeof out));
  char tiny[4];
  TEST_ASSERT_FALSE(vega::mdnsName("vega.local", tiny, sizeof tiny));  // "vega" + NUL needs 5
}

void test_ipv4_only() {
  TEST_ASSERT_TRUE(vega::validIPv4("192.168.0.243"));
  TEST_ASSERT_TRUE(vega::validIPv4("10.0.0.1"));
  TEST_ASSERT_TRUE(vega::validIPv4("255.255.255.255"));
  TEST_ASSERT_FALSE(vega::validIPv4("vega.local"));
  TEST_ASSERT_FALSE(vega::validIPv4("192.168.0"));
  TEST_ASSERT_FALSE(vega::validIPv4("192.168.0.243.1"));
  TEST_ASSERT_FALSE(vega::validIPv4("192.168.0.256"));
  TEST_ASSERT_FALSE(vega::validIPv4("192.168.00.1"));
  TEST_ASSERT_FALSE(vega::validIPv4("192.168.0.1 "));
  TEST_ASSERT_FALSE(vega::validIPv4("1921.168.0.1"));
  TEST_ASSERT_FALSE(vega::validIPv4(""));
  TEST_ASSERT_FALSE(vega::validIPv4("192..0.1"));
  static_assert(vega::ipv4Shape("192.168.0.243"), "an IP passes the build check");
  static_assert(!vega::ipv4Shape("vega.local"), "a name stops the door build");
  static_assert(!vega::ipv4Shape("192.168.1"), "three numbers stop the door build");
}

void test_ssid() {
  TEST_ASSERT_TRUE(vega::validSsid("Phong Tro 302"));
  TEST_ASSERT_TRUE(vega::validSsid("Ph\xc3\xb2ng 302"));  // UTF-8
  TEST_ASSERT_TRUE(vega::validSsid("12345678901234567890123456789012"));
  TEST_ASSERT_FALSE(vega::validSsid(""));
  TEST_ASSERT_FALSE(vega::validSsid("123456789012345678901234567890123"));
  TEST_ASSERT_FALSE(vega::validSsid("bad\nname"));
  TEST_ASSERT_FALSE(vega::validSsid("bad\x7fname"));
}

void test_wifi_password() {
  TEST_ASSERT_TRUE(vega::validWifiPass("12345678"));
  TEST_ASSERT_TRUE(vega::validWifiPass("a b!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"));
  TEST_ASSERT_FALSE(vega::validWifiPass("1234567"));
  TEST_ASSERT_FALSE(vega::validWifiPass("1234567890123456789012345678901234567890123456789012345678901234"));
  TEST_ASSERT_FALSE(vega::validWifiPass("m\xc3\xa2t kh\xe1\xba\xa9u"));  // not ASCII
  TEST_ASSERT_FALSE(vega::validWifiPass("tab\there1"));
}

void test_host() {
  TEST_ASSERT_TRUE(vega::validHost("vega.local"));
  TEST_ASSERT_TRUE(vega::validHost("192.168.0.243"));
  TEST_ASSERT_TRUE(vega::validHost("vega-pi"));
  TEST_ASSERT_FALSE(vega::validHost(""));
  TEST_ASSERT_FALSE(vega::validHost("vega local"));
  TEST_ASSERT_FALSE(vega::validHost("vega.local/"));
  TEST_ASSERT_FALSE(vega::validHost("<script>"));
  TEST_ASSERT_FALSE(vega::validHost("-vega"));
  TEST_ASSERT_FALSE(vega::validHost("vega."));
  TEST_ASSERT_FALSE(vega::validHost("a234567890123456789012345678901234567890123456789012345678901234"));
}

void test_html_escape() {
  char out[64];
  TEST_ASSERT_TRUE(vega::htmlEscape("a\"b<c>&'d", out, sizeof out));
  TEST_ASSERT_EQUAL_STRING("a&quot;b&lt;c&gt;&amp;&#39;d", out);
  char tiny[8];
  TEST_ASSERT_FALSE(vega::htmlEscape("<<<", tiny, sizeof tiny));
  TEST_ASSERT_EQUAL_STRING("", tiny);
}

void test_portal_opens_after_a_minute_without_wifi() {
  vega::PortalClock p(60000, 300000, 30000);
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(1000, false, 0));
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(60999, false, 0));
  TEST_ASSERT_EQUAL(vega::PortalStep::Open, p.tick(61000, false, 0));
  TEST_ASSERT_TRUE(p.open());
}

void test_wifi_back_restarts_the_minute() {
  vega::PortalClock p(60000, 300000, 30000);
  p.tick(0, false, 0);
  p.tick(50000, true, 0);
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(100000, false, 0));
  TEST_ASSERT_EQUAL(vega::PortalStep::Open, p.tick(110000, false, 0));
}

void test_portal_stays_while_the_page_is_used_then_closes_when_idle() {
  vega::PortalClock p(60000, 300000, 30000);
  p.tick(0, false, 0);
  p.tick(60000, false, 0);  // open
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(350000, false, true));  // a page request
  TEST_ASSERT_EQUAL(vega::PortalStep::Retry, p.tick(380000, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::Retry, p.tick(649999, false, false));  // still a try every 30 s
  TEST_ASSERT_EQUAL(vega::PortalStep::Close, p.tick(650000, false, false));
  TEST_ASSERT_FALSE(p.open());
  // then the saved Wi-Fi gets another minute before the page opens again
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(700000, false, 0));
  TEST_ASSERT_EQUAL(vega::PortalStep::Open, p.tick(710000, false, 0));
}

void test_saved_wifi_tried_every_30_s_while_the_page_is_idle() {
  vega::PortalClock p(60000, 300000, 30000);
  p.tick(0, false, false);
  TEST_ASSERT_EQUAL(vega::PortalStep::Open, p.tick(60000, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(89999, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::Retry, p.tick(90000, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(100000, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::Retry, p.tick(120000, false, false));
  // the router is back: the page closes at once, not after the 5 idle minutes
  TEST_ASSERT_EQUAL(vega::PortalStep::Close, p.tick(125000, true, false));
  TEST_ASSERT_FALSE(p.open());
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(200000, true, false));
}

void test_no_retry_while_someone_uses_the_page() {
  vega::PortalClock p(60000, 300000, 30000);
  p.tick(0, false, false);
  p.tick(60000, false, false);  // open
  for (uint32_t t = 70000; t < 200000; t += 10000) TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(t, false, true));
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(219999, false, false));
  TEST_ASSERT_EQUAL(vega::PortalStep::Retry, p.tick(220000, false, false));  // 30 s after the last request
}

void test_millis_wrap() {
  vega::PortalClock p(60000, 300000, 30000);
  p.tick(0xFFFFF000u, false, 0);
  TEST_ASSERT_EQUAL(vega::PortalStep::None, p.tick(0x00001000u, false, 0));
  TEST_ASSERT_EQUAL(vega::PortalStep::Open, p.tick(0xFFFFF000u + 60000u, false, 0));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_local_names_go_to_mdns);
  RUN_TEST(test_ips_and_other_names_do_not);
  RUN_TEST(test_ipv4_only);
  RUN_TEST(test_ssid);
  RUN_TEST(test_wifi_password);
  RUN_TEST(test_host);
  RUN_TEST(test_html_escape);
  RUN_TEST(test_portal_opens_after_a_minute_without_wifi);
  RUN_TEST(test_wifi_back_restarts_the_minute);
  RUN_TEST(test_portal_stays_while_the_page_is_used_then_closes_when_idle);
  RUN_TEST(test_saved_wifi_tried_every_30_s_while_the_page_is_idle);
  RUN_TEST(test_no_retry_while_someone_uses_the_page);
  RUN_TEST(test_millis_wrap);
  return UNITY_END();
}
