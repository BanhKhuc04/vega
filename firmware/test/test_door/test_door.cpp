// pio test -e native: the door lock's decisions (brief 0025 E7-E9), no board needed.
#include <unity.h>

#include "door_logic.h"

using vega::Door;
using vega::DoorConfig;
using vega::Op;

static const DoorConfig CFG = {5000, 5, 60000, 30000};

void setUp() {}
void tearDown() {}

void test_match_opens_for_a_few_seconds() {
  Door d(CFG);
  TEST_ASSERT_FALSE(d.tick(0));
  TEST_ASSERT_TRUE(d.match(1000));
  TEST_ASSERT_TRUE(d.tick(5999));
  TEST_ASSERT_FALSE(d.tick(6000));
}

void test_lockout_after_failed_tries() {
  Door d(CFG);
  for (int i = 0; i < 4; i++) TEST_ASSERT_FALSE(d.noMatch(1000));
  TEST_ASSERT_EQUAL(4, d.tries());
  TEST_ASSERT_TRUE(d.noMatch(2000));  // the 5th starts the lockout
  TEST_ASSERT_TRUE(d.lockedOut());
  TEST_ASSERT_FALSE(d.match(3000));  // a stored finger is ignored too
  TEST_ASSERT_FALSE(d.tick(3000));
  TEST_ASSERT_FALSE(d.noMatch(3000));  // no second lockout event
  d.tick(61999);
  TEST_ASSERT_TRUE(d.lockedOut());
  d.tick(62000);
  TEST_ASSERT_FALSE(d.lockedOut());
  TEST_ASSERT_EQUAL(0, d.tries());
  TEST_ASSERT_TRUE(d.match(62000));
}

void test_exit_button_opens_during_lockout() {
  Door d(CFG);
  for (int i = 0; i < 5; i++) d.noMatch(0);
  TEST_ASSERT_TRUE(d.lockedOut());
  d.unlock(100);
  TEST_ASSERT_TRUE(d.tick(100));
}

void test_match_resets_the_count() {
  Door d(CFG);
  for (int i = 0; i < 4; i++) d.noMatch(0);
  d.match(10);
  for (int i = 0; i < 4; i++) TEST_ASSERT_FALSE(d.noMatch(20));
  TEST_ASSERT_FALSE(d.lockedOut());
}

void test_enrol_needs_the_button_within_the_window() {
  Door d(CFG);
  int id = 0;
  TEST_ASSERT_EQUAL(Op::None, d.takeArmed(0, &id));  // the button alone does nothing
  d.arm(1000, Op::Enroll, 3);
  TEST_ASSERT_EQUAL(Op::Enroll, d.takeArmed(20000, &id));
  TEST_ASSERT_EQUAL(3, id);
  TEST_ASSERT_EQUAL(Op::None, d.takeArmed(20001, &id));  // once only
  d.arm(40000, Op::Delete, 7);
  d.tick(70000);
  TEST_ASSERT_EQUAL(Op::None, d.takeArmed(70000, &id));  // too late
  d.arm(80000, Op::Delete, 7);
  TEST_ASSERT_EQUAL(Op::None, d.takeArmed(110000, &id));  // too late, even without a tick in between
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_match_opens_for_a_few_seconds);
  RUN_TEST(test_lockout_after_failed_tries);
  RUN_TEST(test_exit_button_opens_during_lockout);
  RUN_TEST(test_match_resets_the_count);
  RUN_TEST(test_enrol_needs_the_button_within_the_window);
  return UNITY_END();
}
