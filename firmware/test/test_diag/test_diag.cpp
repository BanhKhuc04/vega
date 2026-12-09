// pio test -e native: the `diag` JSON a board sends (brief 0036), no board needed.
#include <string.h>
#include <unity.h>

#include "diag_logic.h"

void setUp() {}
void tearDown() {}

void test_the_contract_json() {
  char out[96];
  TEST_ASSERT_TRUE(vega::diagJson(out, sizeof out, "a1b2c3d", -61, 3600));
  TEST_ASSERT_EQUAL_STRING("{\"v\":1,\"fw\":\"a1b2c3d\",\"rssi\":-61,\"uptime_s\":3600}", out);
}

void test_rssi_held_to_the_contract_range() {
  char out[96];
  vega::diagJson(out, sizeof out, "dev", 12, 0);
  TEST_ASSERT_NOT_NULL(strstr(out, "\"rssi\":0,"));
  vega::diagJson(out, sizeof out, "dev", -200, 0);
  TEST_ASSERT_NOT_NULL(strstr(out, "\"rssi\":-127,"));
}

void test_too_small_a_buffer_is_refused() {
  char out[16];
  TEST_ASSERT_FALSE(vega::diagJson(out, sizeof out, "a1b2c3d", -61, 3600));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_the_contract_json);
  RUN_TEST(test_rssi_held_to_the_contract_range);
  RUN_TEST(test_too_small_a_buffer_is_refused);
  return UNITY_END();
}
