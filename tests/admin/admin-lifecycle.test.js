/**
 * Doctor verification and account deactivation side effects
 * (docs/adr/0004-doctor-verification.md, docs/adr/0002-appointment-lifecycle.md).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import app from '../../src/app.js';
import { createAdmin, createAuthenticatedUser, createSpecialty } from '../helpers/auth.js';
import { prisma, setupTestDatabase, teardownTestDatabase } from '../helpers/db.js';

let admin;
let spec;

before(async () => {
  await setupTestDatabase();
  admin = await createAdmin();
  spec = await createSpecialty(`Admin Lifecycle ${randomUUID()}`);
});
after(teardownTestDatabase);

const asAdmin = (req) => req.auth(admin.accessToken, { type: 'bearer' });
const verifyRequest = (doctorId, token = admin.accessToken) =>
  request(app).post(`/api/v1/admin/doctors/${doctorId}/verify`).auth(token, { type: 'bearer' });
const doctorRowFor = (userId) => prisma.doctor.findUnique({ where: { user_id: userId } });

const futureDate = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

describe('POST /api/v1/admin/doctors/:id/verify', () => {
  it('makes a self-registered doctor public, and is idempotent', async () => {
    const doctor = await createAuthenticatedUser({
      role: 'DOCTOR',
      specialtyId: spec.id,
      verified: false,
    });
    const { id: doctorId } = await doctorRowFor(doctor.userId);

    assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}`)).status, 404);

    const unverified = await asAdmin(request(app).get('/api/v1/admin/users')).query({
      role: 'DOCTOR',
      isVerified: 'false',
    });
    assert.ok(unverified.body.data.some((user) => user.id === doctor.userId));
    const listed = unverified.body.data.find((user) => user.id === doctor.userId);
    assert.deepEqual(listed.doctor, { id: doctorId, isVerified: false });

    const first = await verifyRequest(doctorId);
    assert.equal(first.status, 200);
    assert.equal(first.body.data.isVerified, true);

    const second = await verifyRequest(doctorId);
    assert.equal(second.status, 200);
    assert.equal(second.body.data.verifiedAt, first.body.data.verifiedAt, 'keeps the first time');

    assert.equal((await request(app).get(`/api/v1/doctors/${doctorId}`)).status, 200);

    // Now verified, the doctor can publish availability.
    const slot = await request(app)
      .post('/api/v1/doctors/me/availability')
      .send({ date: futureDate(10), startTime: '09:00', endTime: '09:30' })
      .auth(doctor.accessToken, { type: 'bearer' });
    assert.equal(slot.status, 201);
  });

  it('returns 404 for an unknown doctor and 403 for non-admins', async () => {
    assert.equal((await verifyRequest(randomUUID())).status, 404);

    const patient = await createAuthenticatedUser();
    assert.equal((await verifyRequest(randomUUID(), patient.accessToken)).status, 403);
  });
});

describe('deactivating an account', () => {
  const seedBooking = async (doctorId, patientId, date, hour, status = 'PENDING') => {
    const slot = await prisma.availability.create({
      data: {
        doctor_id: doctorId,
        date: new Date(`${date}T00:00:00.000Z`),
        start_time: new Date(`1970-01-01T${hour}:00:00.000Z`),
        end_time: new Date(`1970-01-01T${hour}:30:00.000Z`),
        status: 'BOOKED',
      },
    });
    const appointment = await prisma.appointment.create({
      data: { availability_id: slot.id, doctor_id: doctorId, patient_id: patientId, status },
    });
    return { slot, appointment };
  };

  const deactivate = (userId) =>
    asAdmin(request(app).patch(`/api/v1/admin/users/${userId}`)).send({ isActive: false });

  it("cancels a doctor's upcoming appointments and releases the slots, keeping the past", async () => {
    const doctor = await createAuthenticatedUser({ role: 'DOCTOR', specialtyId: spec.id });
    const patient = await createAuthenticatedUser();
    const { id: doctorId } = await doctorRowFor(doctor.userId);
    const { id: patientId } = await prisma.patient.findUnique({
      where: { user_id: patient.userId },
    });

    const upcomingPending = await seedBooking(doctorId, patientId, futureDate(5), '09');
    const upcomingConfirmed = await seedBooking(
      doctorId,
      patientId,
      futureDate(6),
      '09',
      'CONFIRMED'
    );
    const past = await seedBooking(doctorId, patientId, futureDate(-5), '09', 'COMPLETED');

    const response = await deactivate(doctor.userId);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.isActive, false);

    for (const { appointment, slot } of [upcomingPending, upcomingConfirmed]) {
      const row = await prisma.appointment.findUnique({ where: { id: appointment.id } });
      assert.equal(row.status, 'CANCELLED');
      const slotRow = await prisma.availability.findUnique({ where: { id: slot.id } });
      assert.equal(slotRow.status, 'AVAILABLE');
    }
    const pastRow = await prisma.appointment.findUnique({ where: { id: past.appointment.id } });
    assert.equal(pastRow.status, 'COMPLETED', 'history is never rewritten');
  });

  it("cancels a patient's upcoming appointments so the slots can be booked again", async () => {
    const doctor = await createAuthenticatedUser({ role: 'DOCTOR', specialtyId: spec.id });
    const patient = await createAuthenticatedUser();
    const { id: doctorId } = await doctorRowFor(doctor.userId);
    const { id: patientId } = await prisma.patient.findUnique({
      where: { user_id: patient.userId },
    });
    const booking = await seedBooking(doctorId, patientId, futureDate(7), '10');

    assert.equal((await deactivate(patient.userId)).status, 200);

    const slotRow = await prisma.availability.findUnique({ where: { id: booking.slot.id } });
    assert.equal(slotRow.status, 'AVAILABLE');

    const other = await createAuthenticatedUser();
    const rebook = await request(app)
      .post('/api/v1/appointments')
      .send({ availabilityId: booking.slot.id })
      .auth(other.accessToken, { type: 'bearer' });
    assert.equal(rebook.status, 201);
  });

  it('updates updated_at on the account', async () => {
    const patient = await createAuthenticatedUser();
    const before = await prisma.user.findUnique({ where: { id: patient.userId } });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const response = await asAdmin(
      request(app).patch(`/api/v1/admin/users/${patient.userId}`)
    ).send({ fullName: 'Renamed Patient' });

    assert.equal(response.status, 200);
    assert.ok(new Date(response.body.data.updatedAt) > before.updated_at);
  });
});
