// pio test -e native: when a firmware sent over Wi-Fi is kept or rolled back (brief 0027 R1), no board needed.
#include <unity.h>

#include "ota_logic.h"

using vega::OtaCheck;
using vega::OtaVerdict;

void setUp() {}
void tearDown() {}

void test_kept_after_two_minutes_on_mqtt() {
  OtaCheck c(120000, 600000);
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(5000, false));
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(10000, true));
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(129999, true));
  TEST_ASSERT_EQUAL(OtaVerdict::Keep, c.tick(130000, true));
}

void test_a_drop_restarts_the_two_minutes() {
  OtaCheck c(120000, 600000);
  c.tick(10000, true);
  c.tick(100000, false);
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(130000, true));
  TEST_ASSERT_EQUAL(OtaVerdict::Keep, c.tick(250000, true));
}

void test_never_online_rolls_back() {
  OtaCheck c(120000, 600000);
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(599999, false));
  TEST_ASSERT_EQUAL(OtaVerdict::Rollback, c.tick(600000, false));
}

void test_online_at_the_deadline_may_still_be_kept() {
  OtaCheck c(120000, 600000);
  c.tick(550000, true);
  TEST_ASSERT_EQUAL(OtaVerdict::Wait, c.tick(600000, true));
  TEST_ASSERT_EQUAL(OtaVerdict::Keep, c.tick(670000, true));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_kept_after_two_minutes_on_mqtt);
  RUN_TEST(test_a_drop_restarts_the_two_minutes);
  RUN_TEST(test_never_online_rolls_back);
  RUN_TEST(test_online_at_the_deadline_may_still_be_kept);
  return UNITY_END();
}
