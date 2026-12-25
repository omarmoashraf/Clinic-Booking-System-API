/**
 * Clinic scheduling time helpers.
 *
 * All clinic dates/times are interpreted in the single clinic timezone
 * `Africa/Cairo` (PRD decision from Milestone 12). Availability slots are
 * stored as a local DATE plus local start/end TIMEs — canonical wall-clock
 * values with no timezone attached:
 *   - date       → Date at UTC midnight (the calendar day itself)
 *   - start_time → Date anchored at the epoch (UTC time-of-day == wall clock)
 *   - end_time   → Date anchored at the epoch
 *
 * Deciding whether an appointment is "past" needs real instants, so these
 * helpers combine the stored wall-clock values into an instant in
 * Africa/Cairo. The conversion goes through Intl.DateTimeFormat so daylight
 * saving transitions (Egypt reintroduced DST in 2023) are handled by the
 * platform's timezone database instead of a hardcoded UTC+02/+03 offset.
 */

export const CLINIC_TIMEZONE = 'Africa/Cairo';

const wallClockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: CLINIC_TIMEZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/**
 * Offset of the clinic timezone at a given instant, in minutes east of UTC.
 */
const zoneOffsetMinutes = (instant) => {
  const parts = Object.fromEntries(
    wallClockFormatter.formatToParts(instant).map((part) => [part.type, part.value])
  );
  // hour may come back "24" on some platforms; normalize to 0.
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  return Math.round((asUTC - instant.getTime()) / 60000);
};

/**
 * Convert clinic-local wall-clock components to the exact UTC instant that
 * has those wall-clock values in Africa/Cairo. Two-pass offset resolution
 * makes DST transitions deterministic (tests/unit/clinic-time.test.js):
 *   - a time skipped by spring-forward (00:30 when clocks jump 00:00→01:00)
 *     resolves to the instant one gap later (01:30 summer time);
 *   - a time repeated by fall-back (23:30 when clocks go 24:00→23:00)
 *     resolves to its second, standard-time occurrence.
 */
export const clinicWallClockToInstant = ({ year, month, day, hour = 0, minute = 0 }) => {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = zoneOffsetMinutes(new Date(guess));
  guess -= offset * 60000;
  const correctedOffset = zoneOffsetMinutes(new Date(guess));
  if (correctedOffset !== offset) {
    guess -= (correctedOffset - offset) * 60000;
  }
  return new Date(guess);
};

// Both columns are stored canonically (UTC midnight / epoch-anchored), so
// their UTC components are exactly the stored wall-clock values.
const slotInstant = (date, time) =>
  clinicWallClockToInstant({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: time.getUTCHours(),
    minute: time.getUTCMinutes(),
  });

/** The instant a slot (availability row: date + start_time) starts. */
export const slotStartInstant = (slot) => slotInstant(slot.date, slot.start_time);

/** The instant a slot (availability row: date + end_time) ends. */
export const slotEndInstant = (slot) => slotInstant(slot.date, slot.end_time);

/**
 * The current clinic wall-clock moment in the stored conventions:
 *   date → the clinic calendar day at UTC midnight (compare with DATE columns)
 *   time → the clinic time of day anchored at the epoch (compare with TIME)
 * Used to push "has this slot started?" into SQL for listings.
 */
export const clinicNow = (now = new Date()) => {
  const parts = Object.fromEntries(
    wallClockFormatter.formatToParts(now).map((part) => [part.type, part.value])
  );
  return {
    date: new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))),
    time: new Date(
      Date.UTC(1970, 0, 1, Number(parts.hour) % 24, Number(parts.minute), Number(parts.second))
    ),
  };
};

/**
 * Whether a slot has started in clinic time. Before the start an appointment
 * can be booked, confirmed and cancelled; from the start on it can only be
 * resolved (COMPLETED / NO_SHOW by the doctor, EXPIRED by the maintenance job).
 */
export const hasSlotStarted = (slot, now = new Date()) =>
  slotStartInstant(slot).getTime() <= now.getTime();
