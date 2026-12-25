/**
 * Appointment lifecycle rules added with EXPIRED / NO_SHOW
 * (docs/adr/0002-appointment-lifecycle.md), the maintenance job, and the
 * database invariants behind them.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import app from '../../src/app.js';
import { expireStalePending } from '../../src/services/appointments.service.js';
import { createAuthenticatedUser, createSpecialty, insertRefreshToken } from '../helpers/auth.js';
import { prisma, setupTestDatabase, teardownTestDatabase } from '../helpers/db.js';

const statusRequest = (id, status, token) =>
  request(app)
    .patch(`/api/v1/appointments/${id}/status`)
    .send({ status })
    .auth(token, { type: 'bearer' });

const cairoDate = (offsetDays) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};
const PAST = cairoDate(-3);
const FUTURE = cairoDate(3);
const TODAY = cairoDate(0);

let spec;

before(async () => {
  await setupTestDatabase();
  spec = await createSpecialty(`Lifecycle ${randomUUID()}`);
});
after(teardownTestDatabase);

/** A verified doctor and a patient, with their profile row ids. */
const createPair = async () => {
  const doctor = await createAuthenticatedUser({ role: 'DOCTOR', specialtyId: spec.id });
  const patient = await createAuthenticatedUser({ role: 'PATIENT' });
  doctor.doctorId = (await prisma.doctor.findUnique({ where: { user_id: doctor.userId } })).id;
  patient.patientId = (await prisma.patient.findUnique({ where: { user_id: patient.userId } })).id;
  return { doctor, patient };
};

let slotCounter = 0;
/** Seed a BOOKED slot plus appointment; each call uses a distinct hour. */
const seedAppointment = async ({ doctor, patient }, { date, status, start, end }) => {
  slotCounter += 1;
  const hour = String(slotCounter % 23).padStart(2, '0');
  const slot = await prisma.availability.create({
    data: {
      doctor_id: doctor.doctorId,
      date: new Date(`${date}T00:00:00.000Z`),
      start_time: new Date(`1970-01-01T${start ?? `${hour}:00`}:00.000Z`),
      end_time: new Date(`1970-01-01T${end ?? `${hour}:30`}:00.000Z`),
      status: 'BOOKED',
    },
  });
  const appointment = await prisma.appointment.create({
    data: {
      availability_id: slot.id,
      doctor_id: doctor.doctorId,
      patient_id: patient.patientId,
      status,
    },
  });
  return { slot, appointment };
};

describe('NO_SHOW', () => {
  it('lets the doctor mark a started CONFIRMED appointment NO_SHOW', async () => {
    const pair = await createPair();
    const { appointment } = await seedAppointment(pair, { date: PAST, status: 'CONFIRMED' });

    const response = await statusRequest(appointment.id, 'NO_SHOW', pair.doctor.accessToken);

    assert.equal(response.status, 200);
    assert.equal(response.body.data.status, 'NO_SHOW');
  });

  it('refuses NO_SHOW before the slot starts (409) and for patients (403)', async () => {
    const pair = await createPair();
    const { appointment } = await seedAppointment(pair, { date: FUTURE, status: 'CONFIRMED' });

    const early = await statusRequest(appointment.id, 'NO_SHOW', pair.doctor.accessToken);
    assert.equal(early.status, 409);

    const byPatient = await statusRequest(appointment.id, 'NO_SHOW', pair.patient.accessToken);
    assert.equal(byPatient.status, 403);
  });

  it('is terminal', async () => {
    const pair = await createPair();
    const { appointment } = await seedAppointment(pair, { date: PAST, status: 'NO_SHOW' });

    for (const status of ['COMPLETED', 'CANCELLED', 'CONFIRMED']) {
      const response = await statusRequest(appointment.id, status, pair.doctor.accessToken);
      assert.equal(response.status, 409, status);
    }
  });
});

describe('appointments whose slot is in progress', () => {
  it('can no longer be cancelled by either side, but can be completed', async () => {
    const pair = await createPair();
    // Started at 00:00 today, ends 23:59: in progress for the whole day.
    const { appointment } = await seedAppointment(pair, {
      date: TODAY,
      status: 'CONFIRMED',
      start: '00:00',
      end: '23:59',
    });

    const patientCancel = await statusRequest(
      appointment.id,
      'CANCELLED',
      pair.patient.accessToken
    );
    assert.equal(patientCancel.status, 409);
    const doctorCancel = await statusRequest(appointment.id, 'CANCELLED', pair.doctor.accessToken);
    assert.equal(doctorCancel.status, 409);

    const complete = await statusRequest(appointment.id, 'COMPLETED', pair.doctor.accessToken);
    assert.equal(complete.status, 200);
  });
});

describe('expiring stale PENDING appointments', () => {
  it('expires started PENDING appointments only, and is idempotent', async () => {
    const pair = await createPair();
    const stale = await seedAppointment(pair, { date: PAST, status: 'PENDING' });
    const upcoming = await seedAppointment(pair, { date: FUTURE, status: 'PENDING' });
    const confirmedPast = await seedAppointment(pair, { date: PAST, status: 'CONFIRMED' });

    const first = await expireStalePending();
    assert.ok(first >= 1);

    const statusOf = async ({ appointment }) =>
      (await prisma.appointment.findUnique({ where: { id: appointment.id } })).status;
    assert.equal(await statusOf(stale), 'EXPIRED');
    assert.equal(await statusOf(upcoming), 'PENDING');
    assert.equal(await statusOf(confirmedPast), 'CONFIRMED');

    assert.equal(await expireStalePending(), 0, 'a second run changes nothing');
  });

  it('makes EXPIRED terminal for the doctor', async () => {
    const pair = await createPair();
    const { appointment } = await seedAppointment(pair, { date: PAST, status: 'PENDING' });
    await expireStalePending();

    const response = await statusRequest(appointment.id, 'CONFIRMED', pair.doctor.accessToken);
    assert.equal(response.status, 409);
  });

  it('runs end to end through `npm run maintenance` (expiry + token purge)', async () => {
    const pair = await createPair();
    const stale = await seedAppointment(pair, { date: PAST, status: 'PENDING' });
    const expiredToken = await insertRefreshToken({
      userId: pair.patient.userId,
      expiresAt: new Date(Date.now() - 1000),
    });
    const liveTokenRows = await prisma.refreshToken.count({
      where: { expires_at: { gt: new Date() } },
    });

    const script = fileURLToPath(new URL('../../src/scripts/maintenance.js', import.meta.url));
    const result = spawnSync(process.execPath, [script], { env: process.env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);

    const row = await prisma.appointment.findUnique({ where: { id: stale.appointment.id } });
    assert.equal(row.status, 'EXPIRED');
    assert.equal(
      await prisma.refreshToken.count({ where: { expires_at: { lte: new Date() } } }),
      0,
      `expired token ${expiredToken.slice(0, 6)}… must be purged`
    );
    assert.equal(
      await prisma.refreshToken.count({ where: { expires_at: { gt: new Date() } } }),
      liveTokenRows,
      'live tokens (including revoked ones needed for reuse detection) are kept'
    );
  });
});

describe('database invariants', () => {
  it("rejects an appointment whose doctor_id differs from its slot's doctor", async () => {
    const pair = await createPair();
    const other = await createPair();
    const slot = await prisma.availability.create({
      data: {
        doctor_id: pair.doctor.doctorId,
        date: new Date(`${FUTURE}T00:00:00.000Z`),
        start_time: new Date('1970-01-01T05:00:00.000Z'),
        end_time: new Date('1970-01-01T05:30:00.000Z'),
      },
    });

    await assert.rejects(
      () =>
        prisma.appointment.create({
          data: {
            availability_id: slot.id,
            doctor_id: other.doctor.doctorId,
            patient_id: pair.patient.patientId,
          },
        }),
      (error) => error.code === 'P2003'
    );
  });

  it('updates updated_at on every status change', async () => {
    const pair = await createPair();
    const { appointment } = await seedAppointment(pair, { date: FUTURE, status: 'PENDING' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const response = await statusRequest(appointment.id, 'CONFIRMED', pair.doctor.accessToken);

    assert.equal(response.status, 200);
    assert.ok(new Date(response.body.data.updatedAt) > new Date(response.body.data.createdAt));
  });
});
