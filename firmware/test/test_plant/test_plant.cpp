// pio test -e native: the plant waterer's decisions (brief 0025 E5, E6), no board needed.
#include <unity.h>

#include "plant_logic.h"

using vega::Plant;
using vega::PlantConfig;

static const PlantConfig CFG = {35, 8, 30, 30 * 60, 120};
static const uint32_t S = 1000, MIN = 60 * S, GAP = 30 * MIN, DAY = 24 * 60 * MIN;

void setUp() {}
void tearDown() {}

void test_soil_percent() {
  TEST_ASSERT_EQUAL(0, vega::soilPercent(2800, 2800, 1200));
  TEST_ASSERT_EQUAL(100, vega::soilPercent(1200, 2800, 1200));
  TEST_ASSERT_EQUAL(50, vega::soilPercent(2000, 2800, 1200));
  TEST_ASSERT_EQUAL(0, vega::soilPercent(3500, 2800, 1200));
  TEST_ASSERT_EQUAL(100, vega::soilPercent(900, 2800, 1200));
  TEST_ASSERT_FALSE(vega::soilRawOk(0));
  TEST_ASSERT_FALSE(vega::soilRawOk(4095));
  TEST_ASSERT_TRUE(vega::soilRawOk(2000));
}

void test_no_automatic_watering_right_after_boot() {
  Plant p(CFG);
  TEST_ASSERT_FALSE(p.tick(5 * S, 10, false));
  TEST_ASSERT_FALSE(p.tick(GAP - 1, 10, false));
  TEST_ASSERT_TRUE(p.tick(GAP, 10, false));
}

void test_automatic_dose_then_gap() {
  Plant p(CFG);
  TEST_ASSERT_TRUE(p.tick(GAP, 10, false));
  TEST_ASSERT_TRUE(p.tick(GAP + 7 * S, 10, false));
  TEST_ASSERT_FALSE(p.tick(GAP + 8 * S, 10, false));
  TEST_ASSERT_FALSE(p.tick(GAP + 8 * S + GAP - 1, 10, false));
  TEST_ASSERT_TRUE(p.tick(GAP + 8 * S + GAP, 10, false));
}

void test_wet_soil_or_no_reading_does_not_water() {
  Plant p(CFG);
  TEST_ASSERT_FALSE(p.tick(GAP, 35, false));
  TEST_ASSERT_FALSE(p.tick(GAP, -1, false));
}

void test_empty_tank() {
  Plant p(CFG);
  TEST_ASSERT_FALSE(p.tick(GAP, 10, true));
  TEST_ASSERT_EQUAL(0, p.request(GAP, 10, true));
  TEST_ASSERT_EQUAL(10, p.request(GAP, 10, false));
  TEST_ASSERT_TRUE(p.tick(GAP + S, 10, false));
  TEST_ASSERT_FALSE(p.tick(GAP + 2 * S, 10, true));  // the tank runs dry while pumping
}

void test_request_capped_and_stop() {
  Plant p(CFG);
  TEST_ASSERT_EQUAL(30, p.request(0, 300, false));
  TEST_ASSERT_TRUE(p.tick(29 * S, 80, false));
  TEST_ASSERT_FALSE(p.tick(30 * S, 80, false));
  TEST_ASSERT_EQUAL(5, p.request(40 * S, 5, false));
  TEST_ASSERT_EQUAL(0, p.request(41 * S, 0, false));
  TEST_ASSERT_FALSE(p.watering());
}

void test_daily_cap() {
  Plant p(CFG);
  uint32_t t = 0;
  for (int i = 0; i < 4; i++, t += MIN) {  // 4 x 30 s = the 120 s cap
    TEST_ASSERT_EQUAL(30, p.request(t, 30, false));
    p.tick(t + 30 * S, 80, false);
  }
  TEST_ASSERT_EQUAL(0, p.request(t, 10, false));
  TEST_ASSERT_FALSE(p.tick(t + GAP, 10, false));  // automatic watering is capped too
  TEST_ASSERT_EQUAL(10, p.request(DAY, 10, false));
}

void test_restart_counts_the_time_already_pumped() {
  Plant p(CFG);
  for (uint32_t t = 0; t < 3 * MIN; t += MIN) {  // 90 s used
    TEST_ASSERT_EQUAL(30, p.request(t, 30, false));
    p.tick(t + 30 * S, 80, false);
  }
  TEST_ASSERT_EQUAL(30, p.request(3 * MIN, 30, false));
  TEST_ASSERT_EQUAL(20, p.request(3 * MIN + 10 * S, 30, false));  // restarted after 10 s: 20 s of the cap left
  TEST_ASSERT_TRUE(p.tick(3 * MIN + 29 * S, 80, false));
  TEST_ASSERT_FALSE(p.tick(3 * MIN + 30 * S, 80, false));
  TEST_ASSERT_EQUAL(0, p.request(3 * MIN + 31 * S, 5, false));
}

void test_millis_wrap() {
  const uint32_t boot = 0xFFFFFFFFUL - 5 * S;
  Plant p(CFG, boot);
  TEST_ASSERT_EQUAL(8, p.request(boot, 8, false));
  TEST_ASSERT_TRUE(p.tick(boot + 7 * S, 80, false));  // wrapped past 0
  TEST_ASSERT_FALSE(p.tick(boot + 8 * S, 80, false));
}

void test_hold_pauses_automatic_watering_only() {
  Plant p(CFG);
  p.hold(GAP - MIN, 3);
  TEST_ASSERT_FALSE(p.tick(GAP, 10, false));  // dry, but rain is coming
  TEST_ASSERT_EQUAL(8, p.request(GAP, 8, false));  // asking still waters
  TEST_ASSERT_FALSE(p.tick(GAP + 8 * S, 10, false));
  TEST_ASSERT_FALSE(p.tick(GAP - MIN + 3 * 60 * MIN - 1, 10, false));
  TEST_ASSERT_TRUE(p.tick(GAP - MIN + 3 * 60 * MIN, 10, false));  // the pause ran out, still dry: water
  TEST_ASSERT_FALSE(p.tick(GAP - MIN + 3 * 60 * MIN + 8 * S, 10, false));  // that dose ended
  p.hold(GAP * 10, 3);
  TEST_ASSERT_FALSE(p.tick(GAP * 11, 10, false));
  p.hold(GAP * 11, 0);  // 0 ends the pause
  TEST_ASSERT_TRUE(p.tick(GAP * 11 + 1, 10, false));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_soil_percent);
  RUN_TEST(test_no_automatic_watering_right_after_boot);
  RUN_TEST(test_automatic_dose_then_gap);
  RUN_TEST(test_wet_soil_or_no_reading_does_not_water);
  RUN_TEST(test_empty_tank);
  RUN_TEST(test_request_capped_and_stop);
  RUN_TEST(test_daily_cap);
  RUN_TEST(test_restart_counts_the_time_already_pumped);
  RUN_TEST(test_millis_wrap);
  RUN_TEST(test_hold_pauses_automatic_watering_only);
  return UNITY_END();
}
