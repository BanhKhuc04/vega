// pio test -e native: the air conditioner bridge's decisions (brief 0032), no board needed.
#include <unity.h>

#include "ir_logic.h"

using namespace vega;

void setUp() {}
void tearDown() {}

void test_merge_keeps_what_the_set_leaves_out() {
  AcState last;
  last.power = true;
  last.mode = AcMode::Dry;
  last.target = 24;
  last.fan = FanSpeed::High;
  AcChange ch;
  ch.hasTarget = true;
  ch.target = 27;
  const AcState s = merge(last, ch);
  TEST_ASSERT_TRUE(s.power);
  TEST_ASSERT_EQUAL(static_cast<int>(AcMode::Dry), static_cast<int>(s.mode));
  TEST_ASSERT_EQUAL(27, s.target);
  TEST_ASSERT_EQUAL(static_cast<int>(FanSpeed::High), static_cast<int>(s.fan));
}

void test_merge_clamps_the_setpoint() {
  AcChange ch;
  ch.hasTarget = true;
  ch.target = 10;
  TEST_ASSERT_EQUAL(16, merge(AcState(), ch).target);
  ch.target = 40;
  TEST_ASSERT_EQUAL(30, merge(AcState(), ch).target);
  TEST_ASSERT_EQUAL(16, clampTarget(16));
  TEST_ASSERT_EQUAL(30, clampTarget(30));
}

void test_power_off_keeps_the_rest() {
  AcState last;
  last.power = true;
  last.target = 22;
  AcChange ch;
  ch.hasPower = true;
  ch.power = false;
  const AcState s = merge(last, ch);
  TEST_ASSERT_FALSE(s.power);
  TEST_ASSERT_EQUAL(22, s.target);
}

void test_contract_words() {
  AcMode m;
  FanSpeed f;
  TEST_ASSERT_TRUE(parseMode("heat", m));
  TEST_ASSERT_EQUAL_STRING("heat", modeName(m));
  TEST_ASSERT_FALSE(parseMode("turbo", m));
  TEST_ASSERT_FALSE(parseMode(nullptr, m));
  TEST_ASSERT_TRUE(parseFan("medium", f));
  TEST_ASSERT_EQUAL_STRING("medium", fanName(f));
  TEST_ASSERT_FALSE(parseFan("max", f));
}

void test_only_daikin_protocols_irac_can_send() {
  TEST_ASSERT_TRUE(daikinProtocol("DAIKIN"));
  TEST_ASSERT_TRUE(daikinProtocol("DAIKIN312"));
  TEST_ASSERT_FALSE(daikinProtocol("DAIKIN200"));
  TEST_ASSERT_FALSE(daikinProtocol("NEC"));
  TEST_ASSERT_FALSE(daikinProtocol("DAIKIN3"));
  TEST_ASSERT_FALSE(daikinProtocol(nullptr));
}

void test_learn_window_expires_once() {
  LearnWindow w(15000);
  TEST_ASSERT_FALSE(w.expired(100));  // never opened
  w.start(1000);
  TEST_ASSERT_TRUE(w.open());
  TEST_ASSERT_FALSE(w.expired(15999));
  TEST_ASSERT_TRUE(w.expired(16000));
  TEST_ASSERT_FALSE(w.open());
  TEST_ASSERT_FALSE(w.expired(20000));
  w.start(0xFFFFF000u);  // across the millis() wrap
  TEST_ASSERT_FALSE(w.expired(1000));
  TEST_ASSERT_TRUE(w.expired(15000));
}

void test_send_limiter_gap_and_minute_cap() {
  SendLimiter l(1000, 10);
  TEST_ASSERT_TRUE(l.allow(0));
  TEST_ASSERT_FALSE(l.allow(999));
  uint32_t t = 0;
  for (int i = 1; i < 10; i++) TEST_ASSERT_TRUE(l.allow(t += 1000));
  TEST_ASSERT_FALSE(l.allow(t += 1000));  // 11th frame in the same minute
  TEST_ASSERT_TRUE(l.allow(60000));       // a new minute
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_merge_keeps_what_the_set_leaves_out);
  RUN_TEST(test_merge_clamps_the_setpoint);
  RUN_TEST(test_power_off_keeps_the_rest);
  RUN_TEST(test_contract_words);
  RUN_TEST(test_only_daikin_protocols_irac_can_send);
  RUN_TEST(test_learn_window_expires_once);
  RUN_TEST(test_send_limiter_gap_and_minute_cap);
  return UNITY_END();
}
