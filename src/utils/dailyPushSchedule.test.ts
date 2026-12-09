import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_PUSH_DELIVERY_TIME,
  getLocalDeliveryTimeFromDate,
  getNextMessageDayFromClock,
  getTriggerDateForMessageDay,
  getRemainingMessageDays,
} from './dailyPushSchedule';
import { DAILY_PUSH_COUNT } from '../constants/dailyPushMessages';

describe('dailyPushSchedule', () => {
  it('exposes 18:30 as the fixed daily delivery time', () => {
    assert.deepEqual(DAILY_PUSH_DELIVERY_TIME, { hour: 18, minute: 30 });
  });

  it('uses same local hour/minute from opt-in (legacy helper)', () => {
    const optedInAt = new Date('2026-06-01T15:42:00');
    assert.deepEqual(getLocalDeliveryTimeFromDate(optedInAt), { hour: 15, minute: 42 });
  });

  it('schedules day 1 today at 18:30 when opt-in is before 18:30 local', () => {
    const optedInAt = new Date('2026-06-01T17:00:00');
    const trigger = getTriggerDateForMessageDay(optedInAt, 1, DAILY_PUSH_DELIVERY_TIME);
    assert.equal(trigger.getDate(), 1);
    assert.equal(trigger.getMonth(), 5);
    assert.equal(trigger.getHours(), 18);
    assert.equal(trigger.getMinutes(), 30);
  });

  it('schedules day 1 tomorrow at 18:30 when opt-in is after 18:30 local', () => {
    const optedInAt = new Date('2026-06-01T19:15:00');
    const trigger = getTriggerDateForMessageDay(optedInAt, 1, DAILY_PUSH_DELIVERY_TIME);
    assert.equal(trigger.getDate(), 2);
    assert.equal(trigger.getHours(), 18);
    assert.equal(trigger.getMinutes(), 30);
  });

  it('schedules day 1 tomorrow at 18:30 when opt-in is exactly at 18:30 local', () => {
    const optedInAt = new Date('2026-06-01T18:30:00');
    const trigger = getTriggerDateForMessageDay(optedInAt, 1, DAILY_PUSH_DELIVERY_TIME);
    assert.equal(trigger.getDate(), 2);
    assert.equal(trigger.getHours(), 18);
    assert.equal(trigger.getMinutes(), 30);
  });

  it('spaces day 40 thirty-nine calendar days after day 1 fire', () => {
    const optedInAt = new Date('2026-06-01T08:00:00');
    const day1 = getTriggerDateForMessageDay(optedInAt, 1, DAILY_PUSH_DELIVERY_TIME);
    const day40 = getTriggerDateForMessageDay(optedInAt, 40, DAILY_PUSH_DELIVERY_TIME);
    const diffDays = Math.round((day40.getTime() - day1.getTime()) / (24 * 60 * 60 * 1000));
    assert.equal(diffDays, 39);
  });

  it('lists remaining days in order and stops after day 40', () => {
    assert.deepEqual(getRemainingMessageDays(38), [38, 39, 40]);
    assert.deepEqual(
      getRemainingMessageDays(1),
      Array.from({ length: 40 }, (_, i) => i + 1)
    );
    assert.deepEqual(getRemainingMessageDays(41), []);
    assert.deepEqual(getRemainingMessageDays(0), []);
    assert.equal(DAILY_PUSH_COUNT, 40);
  });

  it('fires all 40 messages at 18:30 local, one calendar day apart, then stops', () => {
    const optedInAt = new Date(2026, 0, 31, 12, 0, 0);
    let previous: Date | null = null;

    for (let day = 1; day <= 40; day++) {
      const trigger = getTriggerDateForMessageDay(optedInAt, day, DAILY_PUSH_DELIVERY_TIME);
      assert.equal(trigger.getHours(), 18, `day ${day} hour`);
      assert.equal(trigger.getMinutes(), 30, `day ${day} minute`);
      assert.equal(trigger.getSeconds(), 0, `day ${day} second`);
      if (previous) {
        const hoursApart = (trigger.getTime() - previous.getTime()) / (60 * 60 * 1000);
        assert.ok(hoursApart >= 23 && hoursApart <= 25, `day ${day} spacing ${hoursApart}`);
      }
      previous = trigger;
    }

    assert.throws(() => getTriggerDateForMessageDay(optedInAt, 41, DAILY_PUSH_DELIVERY_TIME), RangeError);

    const day1 = getTriggerDateForMessageDay(optedInAt, 1, DAILY_PUSH_DELIVERY_TIME);
    const day40 = getTriggerDateForMessageDay(optedInAt, 40, DAILY_PUSH_DELIVERY_TIME);
    assert.equal(getNextMessageDayFromClock(optedInAt, DAILY_PUSH_DELIVERY_TIME, new Date(day1.getTime() - 1)), 1);
    assert.equal(getNextMessageDayFromClock(optedInAt, DAILY_PUSH_DELIVERY_TIME, new Date(day1.getTime() + 1)), 2);
    assert.equal(getNextMessageDayFromClock(optedInAt, DAILY_PUSH_DELIVERY_TIME, day40), 41);
    assert.equal(getNextMessageDayFromClock(optedInAt, DAILY_PUSH_DELIVERY_TIME, new Date(day40.getTime() + 1)), 41);
  });
});