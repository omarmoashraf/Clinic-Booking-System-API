/**
 * Pure unit tests for the Africa/Cairo scheduling helpers. Expected instants
 * come from the IANA rules for Egypt in 2025 (DST reintroduced in 2023):
 *   spring forward: 2025-04-25 00:00 (+02) → 01:00 (+03)
 *   fall back:      2025-10-31 00:00 (+03) → 2025-10-30 23:00 (+02)
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clinicNow,
  clinicWallClockToInstant,
  hasSlotStarted,
  slotEndInstant,
  slotStartInstant,
} from '../../src/utils/clinic-time.js';

const instant = (year, month, day, hour, minute) =>
  clinicWallClockToInstant({ year, month, day, hour, minute }).toISOString();

const slot = (date, start, end = '23:59') => ({
  date: new Date(`${date}T00:00:00.000Z`),
  start_time: new Date(`1970-01-01T${start}:00.000Z`),
  end_time: new Date(`1970-01-01T${end}:00.000Z`),
});

describe('clinicWallClockToInstant', () => {
  it('uses UTC+2 in winter and UTC+3 in summer', () => {
    assert.equal(instant(2025, 1, 15, 10, 0), '2025-01-15T08:00:00.000Z');
    assert.equal(instant(2025, 7, 15, 10, 0), '2025-07-15T07:00:00.000Z');
  });

  it('switches offset exactly at the spring-forward boundary', () => {
    assert.equal(instant(2025, 4, 24, 23, 30), '2025-04-24T21:30:00.000Z');
    assert.equal(instant(2025, 4, 25, 1, 30), '2025-04-24T22:30:00.000Z');
  });

  it('moves a non-existent (skipped) local time forward by the gap', () => {
    // 00:30 on 2025-04-25 never happens on Cairo clocks.
    assert.equal(instant(2025, 4, 25, 0, 30), instant(2025, 4, 25, 1, 30));
  });

  it('resolves an ambiguous (repeated) local time to its second occurrence', () => {
    // 23:30 on 2025-10-30 happens at 20:30Z (+03) and again at 21:30Z (+02).
    assert.equal(instant(2025, 10, 30, 23, 30), '2025-10-30T21:30:00.000Z');
  });

  it('switches offset exactly at the fall-back boundary', () => {
    assert.equal(instant(2025, 10, 30, 22, 30), '2025-10-30T19:30:00.000Z');
    assert.equal(instant(2025, 10, 31, 0, 30), '2025-10-30T22:30:00.000Z');
  });
});

describe('slotStartInstant / slotEndInstant', () => {
  it('combine the stored DATE and TIME columns in clinic time', () => {
    const summerSlot = slot('2025-07-15', '09:00', '09:30');
    assert.equal(slotStartInstant(summerSlot).toISOString(), '2025-07-15T06:00:00.000Z');
    assert.equal(slotEndInstant(summerSlot).toISOString(), '2025-07-15T06:30:00.000Z');
  });
});

describe('hasSlotStarted', () => {
  const nineAmCairoSummer = slot('2025-07-15', '09:00');

  it('is false one minute before the start and true at the start', () => {
    assert.equal(hasSlotStarted(nineAmCairoSummer, new Date('2025-07-15T05:59:00Z')), false);
    assert.equal(hasSlotStarted(nineAmCairoSummer, new Date('2025-07-15T06:00:00Z')), true);
  });

  it('uses Cairo time, not UTC or the server timezone', () => {
    // 06:30Z is 09:30 in Cairo (summer): started, although it is not 09:00 UTC yet.
    assert.equal(hasSlotStarted(nineAmCairoSummer, new Date('2025-07-15T06:30:00Z')), true);
  });
});

describe('clinicNow', () => {
  it('returns the Cairo calendar date and time of day in the stored conventions', () => {
    // 21:30Z on July 15 is already 00:30 on July 16 in Cairo (+03).
    const { date, time } = clinicNow(new Date('2025-07-15T21:30:00Z'));
    assert.equal(date.toISOString(), '2025-07-16T00:00:00.000Z');
    assert.equal(time.toISOString(), '1970-01-01T00:30:00.000Z');
  });

  it('agrees with hasSlotStarted on both sides of a slot start', () => {
    const start = slot('2025-01-15', '10:00');
    for (const now of ['2025-01-15T07:59:00Z', '2025-01-15T08:00:00Z', '2025-01-15T08:01:00Z']) {
      const { date, time } = clinicNow(new Date(now));
      const startedPerClinicNow =
        date > start.date || (date.getTime() === start.date.getTime() && time >= start.start_time);
      assert.equal(startedPerClinicNow, hasSlotStarted(start, new Date(now)), now);
    }
  });
});
